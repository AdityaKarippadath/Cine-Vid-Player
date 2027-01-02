import { contextBridge, ipcRenderer, IpcRendererEvent } from 'electron';
import { IPC_CHANNELS } from '../shared/constants';
import {
  LibraryPlaylistRecord,
  LibraryScanProgress,
  LibraryVideoRecord,
  MediaPrepareRequest,
  MediaProcessProgress,
  MenuAction,
  NativeNotificationOptions,
  PlaybackHistoryRecord,
  UpdateStatus,
  WindowState
} from '../shared/types';
import { ElectronAPI } from './types';

const api: ElectronAPI = {
  isElectron: true,
  platform: (process.platform as 'win32' | 'darwin' | 'linux') || 'other',

  getAppInfo: () => ipcRenderer.invoke(IPC_CHANNELS.APP_GET_INFO),

  // Window Controls
  minimizeWindow: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_MINIMIZE),
  maximizeWindow: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_MAXIMIZE),
  closeWindow: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_CLOSE),
  isMaximized: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_IS_MAXIMIZED),
  setAlwaysOnTop: (flag: boolean) => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_SET_ALWAYS_ON_TOP, flag),
  getAlwaysOnTop: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_GET_ALWAYS_ON_TOP),

  onWindowStateChange: (callback: (state: WindowState) => void) => {
    const handler = (_event: IpcRendererEvent, state: WindowState) => callback(state);
    ipcRenderer.on(IPC_CHANNELS.WINDOW_STATE_CHANGED, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.WINDOW_STATE_CHANGED, handler);
    };
  },

  // Native Dialogs & Filesystem
  openFileDialog: (options) => ipcRenderer.invoke(IPC_CHANNELS.DIALOG_OPEN_FILE, options),
  openFolderDialog: (options) => ipcRenderer.invoke(IPC_CHANNELS.DIALOG_OPEN_FOLDER, options),
  scanDirectory: (folderPath: string) => ipcRenderer.invoke(IPC_CHANNELS.FS_SCAN_DIRECTORY, folderPath),
  getFileInfo: (filePath: string) => ipcRenderer.invoke(IPC_CHANNELS.FS_GET_FILE_INFO, filePath),
  getMediaUrl: (filePath: string) => ipcRenderer.invoke(IPC_CHANNELS.FS_GET_MEDIA_URL, filePath),
  readSubtitleFile: (filePath: string) => ipcRenderer.invoke(IPC_CHANNELS.FS_READ_SUBTITLE_FILE, filePath),
  revealInFolder: (filePath: string) => ipcRenderer.invoke(IPC_CHANNELS.FS_REVEAL_IN_FOLDER, filePath),

  // Notifications & UI Prompts
  showMessage: (options) => ipcRenderer.invoke(IPC_CHANNELS.DIALOG_SHOW_MESSAGE, options),
  showNotification: (options: NativeNotificationOptions) =>
    ipcRenderer.invoke(IPC_CHANNELS.DIALOG_SHOW_NOTIFICATION, options),

  // Power Management
  setPlayingState: (isPlaying: boolean) =>
    ipcRenderer.invoke(IPC_CHANNELS.POWER_SET_PLAYING, isPlaying),

  // Persistence
  getStoreValue: <T = unknown>(key: string, defaultValue?: T) =>
    ipcRenderer.invoke(IPC_CHANNELS.STORE_GET, key, defaultValue),
  setStoreValue: <T = unknown>(key: string, value: T) =>
    ipcRenderer.invoke(IPC_CHANNELS.STORE_SET, key, value),
  getWatchHistory: () => ipcRenderer.invoke(IPC_CHANNELS.STORE_GET_HISTORY),
  saveWatchHistory: (item) => ipcRenderer.invoke(IPC_CHANNELS.STORE_SAVE_HISTORY, item),
  clearWatchHistory: () => ipcRenderer.invoke(IPC_CHANNELS.STORE_CLEAR_HISTORY),
  deleteWatchHistoryItem: (idOrPath: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.STORE_DELETE_HISTORY_ITEM, idOrPath),

  getLibraryFolders: () => ipcRenderer.invoke(IPC_CHANNELS.STORE_GET_LIBRARY_FOLDERS),
  addLibraryFolder: (folderPath: string, name?: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.STORE_ADD_LIBRARY_FOLDER, folderPath, name),
  removeLibraryFolder: (folderId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.STORE_REMOVE_LIBRARY_FOLDER, folderId),

  // Smart Media Library Database & Scanner
  getLibrarySnapshot: () => ipcRenderer.invoke(IPC_CHANNELS.LIB_GET_SNAPSHOT),
  upsertLibraryVideos: (videos: LibraryVideoRecord[]) =>
    ipcRenderer.invoke(IPC_CHANNELS.LIB_UPSERT_VIDEOS, videos),
  updateLibraryVideo: (videoId: string, updates: Partial<LibraryVideoRecord>) =>
    ipcRenderer.invoke(IPC_CHANNELS.LIB_UPDATE_VIDEO, videoId, updates),
  deleteLibraryVideo: (videoId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.LIB_DELETE_VIDEO, videoId),
  saveLibraryPlayback: (record: PlaybackHistoryRecord) =>
    ipcRenderer.invoke(IPC_CHANNELS.LIB_SAVE_PLAYBACK, record),
  deleteLibraryPlayback: (videoId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.LIB_DELETE_PLAYBACK, videoId),
  clearLibraryPlayback: () => ipcRenderer.invoke(IPC_CHANNELS.LIB_CLEAR_PLAYBACK),
  addLibraryFolderAndScan: (folderPath: string, name?: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.LIB_ADD_FOLDER, folderPath, name),
  removeLibraryFolderAndUnwatch: (folderId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.LIB_REMOVE_FOLDER, folderId),
  scanLibraryFolderById: (folderId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.LIB_SCAN_FOLDER, folderId),
  scanAllLibraryFolders: () => ipcRenderer.invoke(IPC_CHANNELS.LIB_SCAN_ALL),
  cancelLibraryScan: () => ipcRenderer.invoke(IPC_CHANNELS.LIB_CANCEL_SCAN),
  saveLibraryThumbnail: (videoId: string, dataUrl: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.LIB_SAVE_THUMBNAIL, videoId, dataUrl),
  deleteLibraryThumbnail: (videoId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.LIB_DELETE_THUMBNAIL, videoId),
  createLibraryPlaylist: (
    playlist: Omit<LibraryPlaylistRecord, 'id' | 'dateCreated' | 'dateUpdated'>
  ) => ipcRenderer.invoke(IPC_CHANNELS.LIB_CREATE_PLAYLIST, playlist),
  updateLibraryPlaylist: (
    playlistId: string,
    updates: Partial<Pick<LibraryPlaylistRecord, 'name' | 'description' | 'rulesJson'>>
  ) => ipcRenderer.invoke(IPC_CHANNELS.LIB_UPDATE_PLAYLIST, playlistId, updates),
  deleteLibraryPlaylist: (playlistId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.LIB_DELETE_PLAYLIST, playlistId),
  addVideosToLibraryPlaylist: (playlistId: string, videoIds: string[]) =>
    ipcRenderer.invoke(IPC_CHANNELS.LIB_ADD_TO_PLAYLIST, playlistId, videoIds),
  removeVideoFromLibraryPlaylist: (playlistId: string, videoId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.LIB_REMOVE_FROM_PLAYLIST, playlistId, videoId),
  reorderLibraryPlaylist: (playlistId: string, orderedVideoIds: string[]) =>
    ipcRenderer.invoke(IPC_CHANNELS.LIB_REORDER_PLAYLIST, playlistId, orderedVideoIds),

  onLibraryScanProgress: (callback: (progress: LibraryScanProgress) => void) => {
    const handler = (_event: IpcRendererEvent, progress: LibraryScanProgress) => callback(progress);
    ipcRenderer.on(IPC_CHANNELS.LIB_SCAN_PROGRESS, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.LIB_SCAN_PROGRESS, handler);
    };
  },

  onLibraryUpdated: (callback: () => void) => {
    const handler = () => callback();
    ipcRenderer.on(IPC_CHANNELS.LIB_UPDATED, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.LIB_UPDATED, handler);
    };
  },

  // Media Probing, Remuxing & Transcoding (FFprobe / FFmpeg)
  getFfmpegStatus: (forceRefresh?: boolean) =>
    ipcRenderer.invoke(IPC_CHANNELS.MEDIA_GET_FFMPEG_STATUS, forceRefresh),
  probeMediaFile: (filePath: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.MEDIA_PROBE_FILE, filePath),
  prepareMediaPlayback: (req: MediaPrepareRequest) =>
    ipcRenderer.invoke(IPC_CHANNELS.MEDIA_PREPARE_PLAYBACK, req),
  cancelMediaProcess: (jobId?: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.MEDIA_CANCEL_PROCESS, jobId),
  extractEmbeddedSubtitle: (filePath: string, streamIndex: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.MEDIA_EXTRACT_SUBTITLE, filePath, streamIndex),
  clearMediaCache: () => ipcRenderer.invoke(IPC_CHANNELS.MEDIA_CLEAR_CACHE),
  onMediaProcessProgress: (callback: (progress: MediaProcessProgress) => void) => {
    const handler = (_event: IpcRendererEvent, progress: MediaProcessProgress) => callback(progress);
    ipcRenderer.on(IPC_CHANNELS.MEDIA_PROCESS_PROGRESS, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.MEDIA_PROCESS_PROGRESS, handler);
    };
  },

  // Auto Updater
  checkForUpdates: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATER_CHECK_FOR_UPDATES),
  installUpdate: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATER_INSTALL_UPDATE),

  // Events from Main Process
  onMenuAction: (callback: (action: MenuAction) => void) => {
    const handler = (_event: IpcRendererEvent, action: MenuAction) => callback(action);
    ipcRenderer.on(IPC_CHANNELS.MENU_ACTION, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.MENU_ACTION, handler);
    };
  },

  onFileOpened: (callback: (filePath: string | string[]) => void) => {
    const handler = (_event: IpcRendererEvent, filePath: string | string[]) => callback(filePath);
    ipcRenderer.on(IPC_CHANNELS.FILE_OPENED, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.FILE_OPENED, handler);
    };
  },

  onUpdateStatus: (callback: (status: UpdateStatus) => void) => {
    const handler = (_event: IpcRendererEvent, status: UpdateStatus) => callback(status);
    ipcRenderer.on(IPC_CHANNELS.UPDATE_STATUS, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.UPDATE_STATUS, handler);
    };
  }
};

contextBridge.exposeInMainWorld('electronAPI', api);
