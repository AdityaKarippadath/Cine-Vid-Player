import { ipcMain, shell } from 'electron';
import fs from 'fs';
import path from 'path';
import { IPC_CHANNELS } from '../../shared/constants';
import {
  LibraryPlaylistRecord,
  LibraryVideoRecord,
  PlaybackHistoryRecord
} from '../../shared/types';
import { libraryDatabase } from '../services/libraryDatabase';
import { libraryScanner } from '../services/libraryScanner';
import { logger } from '../services/logger';

export function registerLibraryIpc(): void {
  ipcMain.handle(IPC_CHANNELS.LIB_GET_SNAPSHOT, () => {
    return libraryDatabase.getSnapshot();
  });

  ipcMain.handle(IPC_CHANNELS.LIB_UPSERT_VIDEOS, (_event, videos: LibraryVideoRecord[]) => {
    if (!Array.isArray(videos)) return [];
    return libraryDatabase.upsertVideos(videos);
  });

  ipcMain.handle(
    IPC_CHANNELS.LIB_UPDATE_VIDEO,
    (_event, videoId: string, updates: Partial<LibraryVideoRecord>) => {
      if (typeof videoId !== 'string' || !updates || typeof updates !== 'object') return null;
      return libraryDatabase.updateVideo(videoId, updates);
    }
  );

  ipcMain.handle(IPC_CHANNELS.LIB_DELETE_VIDEO, (_event, videoId: string) => {
    if (typeof videoId !== 'string') return false;
    libraryDatabase.deleteThumbnail(videoId);
    return libraryDatabase.deleteVideo(videoId);
  });

  ipcMain.handle(IPC_CHANNELS.LIB_SAVE_PLAYBACK, (_event, record: PlaybackHistoryRecord) => {
    if (!record || typeof record.videoId !== 'string') return null;
    return libraryDatabase.savePlayback(record);
  });

  ipcMain.handle(IPC_CHANNELS.LIB_DELETE_PLAYBACK, (_event, videoId: string) => {
    if (typeof videoId !== 'string') return false;
    libraryDatabase.deletePlayback(videoId);
    return true;
  });

  ipcMain.handle(IPC_CHANNELS.LIB_CLEAR_PLAYBACK, () => {
    libraryDatabase.clearPlayback();
    return true;
  });

  ipcMain.handle(IPC_CHANNELS.LIB_ADD_FOLDER, (_event, folderPath: string, name?: string) => {
    if (typeof folderPath !== 'string' || !folderPath.trim()) {
      throw new Error('Invalid folder path');
    }
    const resolved = path.resolve(folderPath);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      throw new Error('Selected path is not an accessible directory');
    }
    const folder = libraryDatabase.addFolder(resolved, name);
    libraryScanner.watchFolder(folder);
    void libraryScanner.scanFolder(folder);
    return folder;
  });

  ipcMain.handle(IPC_CHANNELS.LIB_REMOVE_FOLDER, (_event, folderId: string) => {
    if (typeof folderId !== 'string') return false;
    libraryScanner.unwatchFolder(folderId);
    libraryDatabase.removeFolder(folderId);
    return true;
  });

  ipcMain.handle(IPC_CHANNELS.LIB_SCAN_FOLDER, async (_event, folderId: string) => {
    const folder = libraryDatabase.getFolders().find((f) => f.id === folderId);
    if (!folder) return null;
    return libraryScanner.scanFolder(folder);
  });

  ipcMain.handle(IPC_CHANNELS.LIB_SCAN_ALL, async () => {
    await libraryScanner.scanAllFolders();
    return true;
  });

  ipcMain.handle(IPC_CHANNELS.LIB_CANCEL_SCAN, () => {
    libraryScanner.cancelScan();
    return true;
  });

  ipcMain.handle(IPC_CHANNELS.LIB_SAVE_THUMBNAIL, (_event, videoId: string, dataUrl: string) => {
    if (typeof videoId !== 'string' || typeof dataUrl !== 'string') return null;
    return libraryDatabase.saveThumbnail(videoId, dataUrl);
  });

  ipcMain.handle(IPC_CHANNELS.LIB_DELETE_THUMBNAIL, (_event, videoId: string) => {
    if (typeof videoId !== 'string') return false;
    libraryDatabase.deleteThumbnail(videoId);
    return true;
  });

  ipcMain.handle(
    IPC_CHANNELS.LIB_CREATE_PLAYLIST,
    (_event, playlist: Omit<LibraryPlaylistRecord, 'id' | 'dateCreated' | 'dateUpdated'>) => {
      if (!playlist || typeof playlist.name !== 'string' || !playlist.name.trim()) {
        throw new Error('Playlist name is required');
      }
      return libraryDatabase.createPlaylist(playlist);
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.LIB_UPDATE_PLAYLIST,
    (_event, playlistId: string, updates: Partial<Pick<LibraryPlaylistRecord, 'name' | 'description' | 'rulesJson'>>) => {
      if (typeof playlistId !== 'string' || !updates) return null;
      return libraryDatabase.updatePlaylist(playlistId, updates);
    }
  );

  ipcMain.handle(IPC_CHANNELS.LIB_DELETE_PLAYLIST, (_event, playlistId: string) => {
    if (typeof playlistId !== 'string') return false;
    return libraryDatabase.deletePlaylist(playlistId);
  });

  ipcMain.handle(
    IPC_CHANNELS.LIB_ADD_TO_PLAYLIST,
    (_event, playlistId: string, videoIds: string[]) => {
      if (typeof playlistId !== 'string' || !Array.isArray(videoIds)) return [];
      return libraryDatabase.addToPlaylist(playlistId, videoIds);
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.LIB_REMOVE_FROM_PLAYLIST,
    (_event, playlistId: string, videoId: string) => {
      if (typeof playlistId !== 'string' || typeof videoId !== 'string') return false;
      libraryDatabase.removeFromPlaylist(playlistId, videoId);
      return true;
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.LIB_REORDER_PLAYLIST,
    (_event, playlistId: string, orderedVideoIds: string[]) => {
      if (typeof playlistId !== 'string' || !Array.isArray(orderedVideoIds)) return false;
      libraryDatabase.reorderPlaylist(playlistId, orderedVideoIds);
      return true;
    }
  );

  // Safely reveal a local file in OS file explorer
  ipcMain.handle(IPC_CHANNELS.FS_REVEAL_IN_FOLDER, (_event, filePath: string) => {
    if (typeof filePath !== 'string' || !filePath.trim()) return false;
    if (filePath.startsWith('http://') || filePath.startsWith('https://') || filePath.startsWith('blob:')) {
      return false;
    }
    try {
      const resolved = path.resolve(filePath);
      if (!fs.existsSync(resolved)) return false;
      shell.showItemInFolder(resolved);
      return true;
    } catch (err) {
      logger.warn(`Unable to reveal file in folder: ${filePath}`, err);
      return false;
    }
  });
}
