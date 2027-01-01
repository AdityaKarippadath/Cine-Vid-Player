import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { IPC_CHANNELS, SUPPORTED_VIDEO_EXTENSIONS } from '../../shared/constants';
import { LibraryFolder, LibraryScanProgress, LibraryVideoRecord } from '../../shared/types';
import { extractTitleAndYear } from '../../utils/smartPlaylists';
import { getMediaProtocolUrl } from '../fileSystem/scanner';
import { getMainWindow } from '../windows/mainWindow';
import { libraryDatabase } from './libraryDatabase';
import { logger } from './logger';

const VIDEO_EXT_SET = new Set(SUPPORTED_VIDEO_EXTENSIONS.map((e) => `.${e.toLowerCase()}`));

/**
 * Progressive background media folder scanner with cancellation support,
 * duplicate prevention, missing-file reconciliation, and debounced fs.watch.
 */
export class LibraryScannerService {
  private isScanning = false;
  private cancelRequested = false;
  private watchers = new Map<string, fs.FSWatcher>();
  private watcherTimers = new Map<string, NodeJS.Timeout>();

  private emitProgress(progress: LibraryScanProgress): void {
    const win = getMainWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send(IPC_CHANNELS.LIB_SCAN_PROGRESS, progress);
    }
  }

  private emitLibraryUpdated(): void {
    const win = getMainWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send(IPC_CHANNELS.LIB_UPDATED);
    }
  }

  public cancelScan(): void {
    if (this.isScanning) {
      this.cancelRequested = true;
    }
  }

  public async scanFolder(folder: LibraryFolder): Promise<LibraryScanProgress> {
    if (this.isScanning) {
      return {
        isScanning: true,
        folderId: folder.id,
        currentFolder: folder.path,
        filesDiscovered: 0,
        filesProcessed: 0,
        filesRemaining: 0,
        addedCount: 0,
        updatedCount: 0,
        missingCount: 0,
        errors: [{ filePath: folder.path, message: 'Another scan is already in progress' }]
      };
    }

    this.isScanning = true;
    this.cancelRequested = false;

    const progress: LibraryScanProgress = {
      isScanning: true,
      folderId: folder.id,
      currentFolder: folder.path,
      filesDiscovered: 0,
      filesProcessed: 0,
      filesRemaining: 0,
      addedCount: 0,
      updatedCount: 0,
      missingCount: 0,
      errors: []
    };

    try {
      this.emitProgress({ ...progress });

      // Phase 1: Discover nested supported video files asynchronously
      const discoveredPaths: string[] = [];
      const visitedDirs = new Set<string>();

      const walk = async (dir: string, depth: number): Promise<void> => {
        if (this.cancelRequested || depth > 8) return;
        const resolved = path.resolve(dir);
        if (visitedDirs.has(resolved)) return;
        visitedDirs.add(resolved);

        progress.currentFolder = resolved;
        let entries: fs.Dirent[];
        try {
          entries = await fs.promises.readdir(resolved, { withFileTypes: true });
        } catch (err) {
          progress.errors.push({
            filePath: resolved,
            message: err instanceof Error ? err.message : 'Unable to read directory'
          });
          return;
        }

        for (const entry of entries) {
          if (this.cancelRequested) return;
          if (entry.name.startsWith('.')) continue;
          const fullPath = path.join(resolved, entry.name);

          if (entry.isDirectory()) {
            await walk(fullPath, depth + 1);
          } else if (entry.isFile()) {
            const ext = path.extname(entry.name).toLowerCase();
            if (VIDEO_EXT_SET.has(ext)) {
              discoveredPaths.push(fullPath);
              progress.filesDiscovered = discoveredPaths.length;
              progress.filesRemaining = discoveredPaths.length - progress.filesProcessed;
              if (discoveredPaths.length % 20 === 0) {
                this.emitProgress({ ...progress });
              }
            }
          }
        }
      };

      await walk(folder.path, 0);

      if (this.cancelRequested) {
        progress.isScanning = false;
        progress.canceled = true;
        this.emitProgress({ ...progress });
        return progress;
      }

      // Phase 2: Index discovered files in chunks so renderer stays responsive
      const presentPaths = new Set<string>();
      const batch: LibraryVideoRecord[] = [];

      for (let i = 0; i < discoveredPaths.length; i += 1) {
        if (this.cancelRequested) {
          progress.canceled = true;
          break;
        }

        const filePath = discoveredPaths[i];
        presentPaths.add(filePath);
        progress.currentFolder = path.dirname(filePath);

        try {
          const stats = await fs.promises.stat(filePath);
          const fileName = path.basename(filePath);
          const ext = path.extname(fileName).replace(/^\./, '').toUpperCase() || 'VIDEO';
          const { title, year } = extractTitleAndYear(fileName);
          const id = `vid_${crypto.createHash('sha1').update(filePath).digest('hex').slice(0, 14)}`;

          batch.push({
            id,
            filePath,
            mediaUrl: getMediaProtocolUrl(filePath),
            fileName,
            title,
            year,
            folderId: folder.id,
            folderPath: path.dirname(filePath),
            containerFormat: ext,
            duration: 0,
            width: 0,
            height: 0,
            fileSize: stats.size,
            artworkPreference: 'generated',
            dateAdded: stats.birthtimeMs || stats.mtimeMs || Date.now(),
            isFavorite: false,
            isWatched: false,
            isMissing: false
          });
          progress.addedCount += 1;
        } catch (err) {
          progress.errors.push({
            filePath,
            message: err instanceof Error ? err.message : 'Unable to stat file'
          });
        }

        progress.filesProcessed = i + 1;
        progress.filesRemaining = Math.max(0, discoveredPaths.length - progress.filesProcessed);

        if (batch.length >= 25) {
          libraryDatabase.upsertVideos(batch.splice(0, batch.length));
          this.emitProgress({ ...progress });
          this.emitLibraryUpdated();
          // Yield event loop so UI IPC stays snappy
          await new Promise((r) => setImmediate(r));
        }
      }

      if (batch.length > 0) {
        libraryDatabase.upsertVideos(batch.splice(0, batch.length));
      }

      if (!progress.canceled) {
        progress.missingCount = libraryDatabase.markMissingInFolder(folder.path, presentPaths);
        libraryDatabase.updateFolderScanned(folder.id);
        progress.completed = true;
      }

      this.emitLibraryUpdated();
    } catch (err) {
      logger.error(`Library scan failed for ${folder.path}`, err);
      progress.errors.push({
        filePath: folder.path,
        message: err instanceof Error ? err.message : 'Scan error'
      });
    } finally {
      progress.isScanning = false;
      this.isScanning = false;
      this.cancelRequested = false;
      this.emitProgress({ ...progress });
    }

    return progress;
  }

  public async scanAllFolders(): Promise<void> {
    const folders = libraryDatabase.getFolders();
    for (const folder of folders) {
      if (this.cancelRequested) break;
      await this.scanFolder(folder);
    }
  }

  public startWatchingAll(): void {
    const folders = libraryDatabase.getFolders();
    for (const folder of folders) {
      this.watchFolder(folder);
    }
  }

  public watchFolder(folder: LibraryFolder): void {
    if (this.watchers.has(folder.id)) return;
    if (!fs.existsSync(folder.path)) return;

    try {
      const watcher = fs.watch(folder.path, { recursive: true }, (_event, filename) => {
        if (!filename) return;
        const ext = path.extname(filename).toLowerCase();
        if (!VIDEO_EXT_SET.has(ext)) return;

        // Debounce rescan so rapid file copies don't trigger scan storms
        const existingTimer = this.watcherTimers.get(folder.id);
        if (existingTimer) clearTimeout(existingTimer);
        this.watcherTimers.set(
          folder.id,
          setTimeout(() => {
            this.watcherTimers.delete(folder.id);
            if (!this.isScanning) {
              void this.scanFolder(folder);
            }
          }, 2500)
        );
      });

      watcher.on('error', (err) => {
        logger.warn(`Watcher error on ${folder.path}`, err);
      });

      this.watchers.set(folder.id, watcher);
    } catch (err) {
      logger.warn(`Recursive watch not supported on ${folder.path}`, err);
    }
  }

  public unwatchFolder(folderId: string): void {
    const timer = this.watcherTimers.get(folderId);
    if (timer) {
      clearTimeout(timer);
      this.watcherTimers.delete(folderId);
    }
    const watcher = this.watchers.get(folderId);
    if (watcher) {
      try {
        watcher.close();
      } catch {
        // Ignore close error
      }
      this.watchers.delete(folderId);
    }
  }

  public cleanup(): void {
    this.cancelScan();
    for (const timer of this.watcherTimers.values()) {
      clearTimeout(timer);
    }
    this.watcherTimers.clear();
    for (const watcher of this.watchers.values()) {
      try {
        watcher.close();
      } catch {
        // Ignore close error
      }
    }
    this.watchers.clear();
  }
}

export const libraryScanner = new LibraryScannerService();
