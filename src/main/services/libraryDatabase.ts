import { app } from 'electron';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  LibraryDatabaseSnapshot,
  LibraryFolder,
  LibraryPlaylistRecord,
  LibraryVideoRecord,
  PlaybackHistoryRecord,
  PlaylistVideoJoinRecord
} from '../../shared/types';
import { getBuiltInSmartPlaylists } from '../../utils/smartPlaylists';
import { getMediaProtocolUrl } from '../fileSystem/scanner';
import { logger } from './logger';
import { storeService } from './storeService';
import {
  computeVideoPlaybackPatch,
  hasMeaningfulPlaybackChange,
  normalizePlaybackRecord
} from '../../utils/playbackTracking';

const CURRENT_SCHEMA_VERSION = 1;

function createEmptyDb(): LibraryDatabaseSnapshot {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    videos: [],
    playbackHistory: [],
    folders: [],
    playlists: [],
    playlistVideos: []
  };
}

/**
 * Normalized, indexed, transaction-safe relational Library Database for Electron main process.
 *
 * Entities mirror the requested relational schema:
 * - videos (UNIQUE filePath)
 * - playbackHistory (FK videoId -> videos.id ON DELETE CASCADE)
 * - folders (UNIQUE path)
 * - playlists (manual | smart-builtin | smart-custom)
 * - playlistVideos (FK playlistId -> playlists.id, FK videoId -> videos.id, sortOrder)
 *
 * Persisted atomically via temp-file + rename so crashes during playback or scanning
 * never corrupt the database file.
 */
export class LibraryDatabaseService {
  private dbPath = '';
  private thumbnailCacheDir = '';
  private db: LibraryDatabaseSnapshot = createEmptyDb();
  private isLoaded = false;
  private saveTimer: NodeJS.Timeout | null = null;
  private isSaving = false;
  private saveQueued = false;

  // In-memory secondary indexes for fast lookups on large libraries
  private videoById = new Map<string, LibraryVideoRecord>();
  private videoByPath = new Map<string, LibraryVideoRecord>();
  private historyByVideoId = new Map<string, PlaybackHistoryRecord>();

  private ensureInit(): void {
    if (this.isLoaded) return;
    try {
      const userDataPath = app.getPath('userData');
      this.dbPath = path.join(userDataPath, 'cine-library-db.json');
      this.thumbnailCacheDir = path.join(userDataPath, 'thumbnails');
      if (!fs.existsSync(this.thumbnailCacheDir)) {
        fs.mkdirSync(this.thumbnailCacheDir, { recursive: true });
      }
      this.load();
    } catch (err) {
      logger.error('Failed to initialize LibraryDatabaseService', err);
      this.db = createEmptyDb();
      this.rebuildIndexes();
      this.isLoaded = true;
    }
  }

  public getThumbnailCacheDir(): string {
    this.ensureInit();
    return this.thumbnailCacheDir;
  }

  private load(): void {
    if (fs.existsSync(this.dbPath)) {
      try {
        const raw = fs.readFileSync(this.dbPath, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<LibraryDatabaseSnapshot>;
        this.db = {
          schemaVersion: parsed.schemaVersion || 1,
          videos: Array.isArray(parsed.videos) ? parsed.videos : [],
          playbackHistory: Array.isArray(parsed.playbackHistory) ? parsed.playbackHistory : [],
          folders: Array.isArray(parsed.folders) ? parsed.folders : [],
          playlists: Array.isArray(parsed.playlists) ? parsed.playlists : [],
          playlistVideos: Array.isArray(parsed.playlistVideos) ? parsed.playlistVideos : []
        };
        this.runMigrations();
      } catch (err) {
        logger.error('Library DB corrupted or unreadable; starting fresh backup', err);
        try {
          fs.copyFileSync(this.dbPath, `${this.dbPath}.bak-${Date.now()}`);
        } catch {
          // Ignore backup error
        }
        this.db = createEmptyDb();
        this.migrateFromLegacyStore();
        this.saveSyncAtomic();
      }
    } else {
      this.db = createEmptyDb();
      this.migrateFromLegacyStore();
      this.saveSyncAtomic();
    }

    this.rebuildIndexes();
    this.isLoaded = true;
    logger.info(
      `Library DB ready: ${this.db.videos.length} videos, ${this.db.folders.length} folders, ${this.db.playlists.length} custom playlists`
    );
  }

  private runMigrations(): void {
    let changed = false;
    if (this.db.schemaVersion < CURRENT_SCHEMA_VERSION) {
      this.db.schemaVersion = CURRENT_SCHEMA_VERSION;
      changed = true;
    }

    const removedSampleIds = new Set(
      this.db.videos.filter((v) => v.isSample).map((v) => v.id)
    );
    if (removedSampleIds.size > 0) {
      this.db.videos = this.db.videos.filter((v) => !removedSampleIds.has(v.id));
      this.db.playbackHistory = this.db.playbackHistory.filter(
        (h) => !removedSampleIds.has(h.videoId)
      );
      this.db.playlistVideos = this.db.playlistVideos.filter(
        (pv) => !removedSampleIds.has(pv.videoId)
      );
      changed = true;
    }

    if (changed) {
      this.saveSyncAtomic();
    }
  }

  /**
   * Backward-compatible migration from legacy cine-player-data.json store.
   */
  private migrateFromLegacyStore(): void {
    try {
      const legacyFolders = storeService.getLibraryFolders();
      const legacyHistory = storeService.getWatchHistory();
      const existingPaths = new Set(this.db.folders.map((f) => f.path));

      for (const folder of legacyFolders) {
        if (folder.path && !existingPaths.has(folder.path)) {
          this.db.folders.push({ ...folder });
          existingPaths.add(folder.path);
        }
      }

      const existingVideoPaths = new Set(this.db.videos.map((v) => v.filePath));
      for (const item of legacyHistory) {
        if (!item.filePath || existingVideoPaths.has(item.filePath)) continue;
        const vidId = `vid_${crypto.createHash('sha1').update(item.filePath).digest('hex').slice(0, 14)}`;
        const ext = path.extname(item.filePath).replace(/^\./, '').toUpperCase() || 'MP4';
        this.db.videos.push({
          id: vidId,
          filePath: item.filePath,
          mediaUrl: item.filePath.startsWith('http')
            ? item.filePath
            : getMediaProtocolUrl(item.filePath),
          fileName: path.basename(item.filePath),
          title: item.title || path.basename(item.filePath),
          containerFormat: ext,
          duration: item.duration || 0,
          width: 0,
          height: 0,
          fileSize: item.fileSize || 0,
          artworkPreference: 'generated',
          dateAdded: item.lastPlayed || Date.now(),
          lastPlayed: item.lastPlayed || null,
          isFavorite: false,
          isWatched: Boolean(item.completed)
        });
        this.db.playbackHistory.push({
          id: `ph_${vidId}`,
          videoId: vidId,
          playbackPosition: item.position || 0,
          duration: item.duration || 0,
          watchedSeconds: item.completed ? item.duration : item.position || 0,
          completionStatus: item.completed ? 'completed' : item.position >= 5 ? 'in-progress' : 'unwatched',
          lastUpdated: item.lastPlayed || Date.now()
        });
        existingVideoPaths.add(item.filePath);
      }
    } catch (err) {
      logger.warn('Legacy store migration note', err);
    }
  }

  private rebuildIndexes(): void {
    this.videoById.clear();
    this.videoByPath.clear();
    this.historyByVideoId.clear();

    for (const v of this.db.videos) {
      this.videoById.set(v.id, v);
      this.videoByPath.set(v.filePath, v);
    }
    for (const h of this.db.playbackHistory) {
      this.historyByVideoId.set(h.videoId, h);
    }
  }

  private saveSyncAtomic(): void {
    if (!this.dbPath) return;
    try {
      const dir = path.dirname(this.dbPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const tempPath = `${this.dbPath}.tmp`;
      fs.writeFileSync(tempPath, JSON.stringify(this.db, null, 2), 'utf-8');
      fs.renameSync(tempPath, this.dbPath);
    } catch (err) {
      logger.error('Failed to persist library database synchronously', err);
    }
  }

  private scheduleSave(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
    }
    this.saveTimer = setTimeout(() => {
      void this.flushAsync();
    }, 250);
  }

  public async flushAsync(): Promise<void> {
    if (!this.dbPath) return;
    if (this.isSaving) {
      this.saveQueued = true;
      return;
    }

    this.isSaving = true;
    try {
      const dir = path.dirname(this.dbPath);
      if (!fs.existsSync(dir)) {
        await fs.promises.mkdir(dir, { recursive: true });
      }
      const tempPath = `${this.dbPath}.tmp`;
      await fs.promises.writeFile(tempPath, JSON.stringify(this.db, null, 2), 'utf-8');
      await fs.promises.rename(tempPath, this.dbPath);
    } catch (err) {
      logger.error('Failed to persist library database asynchronously', err);
    } finally {
      this.isSaving = false;
      if (this.saveQueued) {
        this.saveQueued = false;
        void this.flushAsync();
      }
    }
  }

  public flushSyncOnExit(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (this.isLoaded) {
      this.saveSyncAtomic();
    }
  }

  public getSnapshot(): LibraryDatabaseSnapshot {
    this.ensureInit();
    // Always combine built-in smart playlist definitions dynamically (never duplicated)
    const builtIns = getBuiltInSmartPlaylists();
    const customAndManual = this.db.playlists.filter((p) => p.playlistType !== 'smart-builtin');
    return {
      schemaVersion: this.db.schemaVersion,
      videos: [...this.db.videos],
      playbackHistory: [...this.db.playbackHistory],
      folders: [...this.db.folders],
      playlists: [...builtIns, ...customAndManual],
      playlistVideos: [...this.db.playlistVideos]
    };
  }

  public upsertVideos(incoming: LibraryVideoRecord[]): LibraryVideoRecord[] {
    this.ensureInit();
    const result: LibraryVideoRecord[] = [];

    for (const next of incoming) {
      if (!next.filePath) continue;
      const existing = this.videoByPath.get(next.filePath);
      if (!existing) {
        const record: LibraryVideoRecord = {
          ...next,
          id: next.id || `vid_${crypto.createHash('sha1').update(next.filePath).digest('hex').slice(0, 14)}`,
          artworkPreference: next.artworkPreference || 'generated',
          dateAdded: next.dateAdded || Date.now(),
          isFavorite: Boolean(next.isFavorite),
          isWatched: Boolean(next.isWatched),
          isMissing: false
        };
        this.db.videos.push(record);
        this.videoById.set(record.id, record);
        this.videoByPath.set(record.filePath, record);
        result.push(record);
      } else {
        const merged: LibraryVideoRecord = {
          ...existing,
          mediaUrl: next.mediaUrl || existing.mediaUrl,
          fileSize: next.fileSize || existing.fileSize,
          fileName: next.fileName || existing.fileName,
          folderId: next.folderId ?? existing.folderId,
          folderPath: next.folderPath ?? existing.folderPath,
          isMissing: false,
          duration: next.duration > 0 ? next.duration : existing.duration,
          width: next.width > 0 ? next.width : existing.width,
          height: next.height > 0 ? next.height : existing.height,
          frameRate: next.frameRate ?? existing.frameRate,
          videoCodec: next.videoCodec || existing.videoCodec,
          audioCodec: next.audioCodec || existing.audioCodec,
          thumbnailPath: existing.thumbnailPath || next.thumbnailPath,
          posterPath: existing.posterPath || next.posterPath
        };
        const idx = this.db.videos.findIndex((v) => v.id === existing.id);
        if (idx !== -1) this.db.videos[idx] = merged;
        this.videoById.set(merged.id, merged);
        this.videoByPath.set(merged.filePath, merged);
        result.push(merged);
      }
    }

    this.recomputeFolderCounts();
    this.scheduleSave();
    return result;
  }

  public updateVideo(
    videoId: string,
    updates: Partial<LibraryVideoRecord>
  ): LibraryVideoRecord | null {
    this.ensureInit();
    const existing = this.videoById.get(videoId);
    if (!existing) return null;

    const updated: LibraryVideoRecord = {
      ...existing,
      ...updates,
      id: existing.id,
      filePath: existing.filePath
    };
    const idx = this.db.videos.findIndex((v) => v.id === videoId);
    if (idx !== -1) this.db.videos[idx] = updated;
    this.videoById.set(updated.id, updated);
    this.videoByPath.set(updated.filePath, updated);

    if (typeof updates.isWatched === 'boolean') {
      const hist = this.historyByVideoId.get(videoId);
      if (hist) {
        hist.completionStatus = updates.isWatched
          ? 'completed'
          : hist.playbackPosition >= 5
            ? 'in-progress'
            : 'unwatched';
        hist.lastUpdated = Date.now();
      } else if (updates.isWatched) {
        const newHist: PlaybackHistoryRecord = {
          id: `ph_${videoId}`,
          videoId,
          playbackPosition: updated.duration || 0,
          duration: updated.duration || 0,
          watchedSeconds: updated.duration || 0,
          completionStatus: 'completed',
          lastUpdated: Date.now()
        };
        this.db.playbackHistory.push(newHist);
        this.historyByVideoId.set(videoId, newHist);
      }
    }

    this.scheduleSave();
    return updated;
  }

  public deleteVideo(videoId: string): boolean {
    this.ensureInit();
    const existing = this.videoById.get(videoId);
    if (!existing) return false;

    // Cascade delete from videos, playbackHistory, and playlistVideos
    this.db.videos = this.db.videos.filter((v) => v.id !== videoId);
    this.db.playbackHistory = this.db.playbackHistory.filter((h) => h.videoId !== videoId);
    this.db.playlistVideos = this.db.playlistVideos.filter((pv) => pv.videoId !== videoId);

    this.videoById.delete(videoId);
    this.videoByPath.delete(existing.filePath);
    this.historyByVideoId.delete(videoId);

    this.recomputeFolderCounts();
    this.scheduleSave();
    return true;
  }

  public markMissingInFolder(folderPath: string, presentPaths: Set<string>): number {
    this.ensureInit();
    let missingCount = 0;
    const normalizedFolder = path.resolve(folderPath) + path.sep;

    for (const v of this.db.videos) {
      if (v.isSample || v.filePath.startsWith('http') || v.filePath.startsWith('blob:')) continue;
      const resolvedVideo = path.resolve(v.filePath);
      if (resolvedVideo.startsWith(normalizedFolder) && !presentPaths.has(v.filePath)) {
        if (!v.isMissing) {
          v.isMissing = true;
          missingCount += 1;
        }
      }
    }

    if (missingCount > 0) {
      this.recomputeFolderCounts();
      this.scheduleSave();
    }
    return missingCount;
  }

  public savePlayback(record: PlaybackHistoryRecord): PlaybackHistoryRecord {
    this.ensureInit();
    const normalized = normalizePlaybackRecord(record);
    const existing = this.historyByVideoId.get(normalized.videoId);

    if (
      existing &&
      !hasMeaningfulPlaybackChange(existing, normalized, { positionThresholdSec: 0.5 })
    ) {
      return existing;
    }

    const saved: PlaybackHistoryRecord = {
      ...normalized,
      id: existing?.id || normalized.id || `ph_${normalized.videoId}`
    };

    if (existing) {
      const idx = this.db.playbackHistory.findIndex((h) => h.videoId === normalized.videoId);
      if (idx !== -1) this.db.playbackHistory[idx] = saved;
    } else {
      this.db.playbackHistory.push(saved);
    }
    this.historyByVideoId.set(normalized.videoId, saved);

    const video = this.videoById.get(normalized.videoId);
    if (video) {
      const patch = computeVideoPlaybackPatch(video, saved, true);
      if (patch) {
        Object.assign(video, patch);
      }
    }

    this.scheduleSave();
    return saved;
  }

  public deletePlayback(videoId: string): void {
    this.ensureInit();
    this.db.playbackHistory = this.db.playbackHistory.filter((h) => h.videoId !== videoId);
    this.historyByVideoId.delete(videoId);
    this.scheduleSave();
  }

  public clearPlayback(): void {
    this.ensureInit();
    this.db.playbackHistory = [];
    this.historyByVideoId.clear();
    this.scheduleSave();
  }

  // Folders
  public getFolders(): LibraryFolder[] {
    this.ensureInit();
    return [...this.db.folders];
  }

  public addFolder(folderPath: string, name?: string): LibraryFolder {
    this.ensureInit();
    const resolved = path.resolve(folderPath);
    const existing = this.db.folders.find((f) => path.resolve(f.path) === resolved);
    if (existing) return existing;

    const folder: LibraryFolder = {
      id: `lib_${crypto.createHash('sha1').update(resolved).digest('hex').slice(0, 12)}`,
      path: resolved,
      name: name || path.basename(resolved) || resolved,
      addedAt: Date.now(),
      fileCount: 0
    };
    this.db.folders.push(folder);
    this.scheduleSave();
    return folder;
  }

  public updateFolderScanned(folderId: string): void {
    this.ensureInit();
    const folder = this.db.folders.find((f) => f.id === folderId);
    if (!folder) return;
    folder.lastScanned = Date.now();
    this.recomputeFolderCounts();
    this.scheduleSave();
  }

  public removeFolder(folderId: string): void {
    this.ensureInit();
    const target = this.db.folders.find((f) => f.id === folderId || f.path === folderId);
    if (!target) return;
    this.db.folders = this.db.folders.filter((f) => f.id !== target.id);
    // Keep playback history if desired, or unlink folderId from videos
    for (const v of this.db.videos) {
      if (v.folderId === target.id) {
        v.folderId = null;
      }
    }
    this.scheduleSave();
  }

  private recomputeFolderCounts(): void {
    const counts = new Map<string, number>();
    for (const v of this.db.videos) {
      if (v.isMissing || !v.folderId) continue;
      counts.set(v.folderId, (counts.get(v.folderId) || 0) + 1);
    }
    for (const f of this.db.folders) {
      f.fileCount = counts.get(f.id) || 0;
    }
  }

  // Playlists
  public createPlaylist(
    playlist: Omit<LibraryPlaylistRecord, 'id' | 'dateCreated' | 'dateUpdated'>
  ): LibraryPlaylistRecord {
    this.ensureInit();
    const now = Date.now();
    const created: LibraryPlaylistRecord = {
      ...playlist,
      id: `pl_${now}_${crypto.randomBytes(3).toString('hex')}`,
      dateCreated: now,
      dateUpdated: now
    };
    this.db.playlists.push(created);
    this.scheduleSave();
    return created;
  }

  public updatePlaylist(
    playlistId: string,
    updates: Partial<Pick<LibraryPlaylistRecord, 'name' | 'description' | 'rulesJson'>>
  ): LibraryPlaylistRecord | null {
    this.ensureInit();
    const existing = this.db.playlists.find((p) => p.id === playlistId);
    if (!existing || existing.playlistType === 'smart-builtin') return null;
    const updated: LibraryPlaylistRecord = {
      ...existing,
      ...updates,
      dateUpdated: Date.now()
    };
    const idx = this.db.playlists.findIndex((p) => p.id === playlistId);
    if (idx !== -1) this.db.playlists[idx] = updated;
    this.scheduleSave();
    return updated;
  }

  public deletePlaylist(playlistId: string): boolean {
    this.ensureInit();
    const idx = this.db.playlists.findIndex((p) => p.id === playlistId);
    if (idx === -1) return false;
    this.db.playlists.splice(idx, 1);
    // Cascade delete join entries
    this.db.playlistVideos = this.db.playlistVideos.filter((pv) => pv.playlistId !== playlistId);
    this.scheduleSave();
    return true;
  }

  public addToPlaylist(playlistId: string, videoIds: string[]): PlaylistVideoJoinRecord[] {
    this.ensureInit();
    const existingIds = new Set(
      this.db.playlistVideos.filter((pv) => pv.playlistId === playlistId).map((pv) => pv.videoId)
    );
    let maxOrder = this.db.playlistVideos
      .filter((pv) => pv.playlistId === playlistId)
      .reduce((max, pv) => Math.max(max, pv.sortOrder), -1);

    const added: PlaylistVideoJoinRecord[] = [];
    for (const videoId of videoIds) {
      if (existingIds.has(videoId) || !this.videoById.has(videoId)) continue;
      maxOrder += 1;
      const entry: PlaylistVideoJoinRecord = {
        id: `pv_${playlistId}_${videoId}`,
        playlistId,
        videoId,
        sortOrder: maxOrder
      };
      this.db.playlistVideos.push(entry);
      existingIds.add(videoId);
      added.push(entry);
    }

    if (added.length > 0) {
      this.scheduleSave();
    }
    return added;
  }

  public removeFromPlaylist(playlistId: string, videoId: string): void {
    this.ensureInit();
    this.db.playlistVideos = this.db.playlistVideos.filter(
      (pv) => !(pv.playlistId === playlistId && pv.videoId === videoId)
    );
    this.normalizePlaylistOrders(playlistId);
    this.scheduleSave();
  }

  public reorderPlaylist(playlistId: string, orderedVideoIds: string[]): void {
    this.ensureInit();
    const others = this.db.playlistVideos.filter((pv) => pv.playlistId !== playlistId);
    const currentMap = new Map(
      this.db.playlistVideos
        .filter((pv) => pv.playlistId === playlistId)
        .map((pv) => [pv.videoId, pv])
    );
    const reordered: PlaylistVideoJoinRecord[] = [];
    orderedVideoIds.forEach((vidId, idx) => {
      const existing = currentMap.get(vidId);
      if (existing) {
        reordered.push({ ...existing, sortOrder: idx });
        currentMap.delete(vidId);
      }
    });
    // Preserve any unmentioned entries at the end
    for (const remaining of currentMap.values()) {
      reordered.push({ ...remaining, sortOrder: reordered.length });
    }
    this.db.playlistVideos = [...others, ...reordered];
    this.scheduleSave();
  }

  private normalizePlaylistOrders(playlistId: string): void {
    const items = this.db.playlistVideos
      .filter((pv) => pv.playlistId === playlistId)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    items.forEach((item, idx) => {
      item.sortOrder = idx;
    });
  }

  // Safe Thumbnail Cache (strictly confined inside userData/thumbnails/)
  public saveThumbnail(videoId: string, dataUrl: string): string | null {
    this.ensureInit();
    if (!videoId || !dataUrl || !dataUrl.startsWith('data:image/')) {
      return null;
    }

    try {
      const match = /^data:image\/(jpeg|jpg|png|webp);base64,(.+)$/i.exec(dataUrl);
      if (!match) return null;

      const ext = match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase();
      const buffer = Buffer.from(match[2], 'base64');
      // Guard against oversized payloads (> 5 MB)
      if (buffer.length === 0 || buffer.length > 5 * 1024 * 1024) {
        return null;
      }

      const safeHash = crypto.createHash('sha256').update(videoId).digest('hex').slice(0, 24);
      const targetPath = path.resolve(this.thumbnailCacheDir, `${safeHash}.${ext}`);
      const baseDir = path.resolve(this.thumbnailCacheDir) + path.sep;
      if (!targetPath.startsWith(baseDir)) {
        logger.warn(`Blocked unsafe thumbnail write path: ${targetPath}`);
        return null;
      }

      fs.writeFileSync(targetPath, buffer);
      const mediaUrl = getMediaProtocolUrl(targetPath);
      this.updateVideo(videoId, { thumbnailPath: mediaUrl, thumbnailError: false });
      return mediaUrl;
    } catch (err) {
      logger.error(`Failed saving cached thumbnail for ${videoId}`, err);
      return null;
    }
  }

  public deleteThumbnail(videoId: string): void {
    this.ensureInit();
    const safeHash = crypto.createHash('sha256').update(videoId).digest('hex').slice(0, 24);
    const baseDir = path.resolve(this.thumbnailCacheDir) + path.sep;
    for (const ext of ['jpg', 'png', 'webp']) {
      const candidate = path.resolve(this.thumbnailCacheDir, `${safeHash}.${ext}`);
      if (candidate.startsWith(baseDir) && fs.existsSync(candidate)) {
        try {
          fs.unlinkSync(candidate);
        } catch {
          // Ignore delete errors
        }
      }
    }
  }
}

export const libraryDatabase = new LibraryDatabaseService();
