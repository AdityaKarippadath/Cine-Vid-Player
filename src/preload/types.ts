import {
  AppInfo,
  DirectoryScanResult,
  ExtractedSubtitleResult,
  FfmpegStatus,
  LibraryDatabaseSnapshot,
  LibraryFolder,
  LibraryPlaylistRecord,
  LibraryScanProgress,
  LibraryVideoRecord,
  MediaFileInfo,
  MediaPrepareRequest,
  MediaProbeResult,
  MediaProcessProgress,
  MediaProcessResult,
  MenuAction,
  NativeNotificationOptions,
  OpenFileDialogResult,
  OpenFolderDialogResult,
  PlaybackHistoryRecord,
  PlaylistVideoJoinRecord,
  UpdateStatus,
  WatchHistoryItem,
  WindowState
} from '../shared/types';

export interface ElectronAPI {
  // App info & Environment
  isElectron: boolean;
  platform: 'win32' | 'darwin' | 'linux' | 'other';
  getAppInfo: () => Promise<AppInfo>;

  // Window Controls
  minimizeWindow: () => Promise<void>;
  maximizeWindow: () => Promise<void>;
  closeWindow: () => Promise<void>;
  isMaximized: () => Promise<boolean>;
  setAlwaysOnTop: (alwaysOnTop: boolean) => Promise<boolean>;
  getAlwaysOnTop: () => Promise<boolean>;
  onWindowStateChange: (callback: (state: WindowState) => void) => () => void;

  // Native Dialogs & Filesystem
  openFileDialog: (options?: { multiSelections?: boolean; defaultPath?: string }) => Promise<OpenFileDialogResult>;
  openFolderDialog: (options?: { defaultPath?: string }) => Promise<OpenFolderDialogResult>;
  scanDirectory: (folderPath: string) => Promise<DirectoryScanResult>;
  getFileInfo: (filePath: string) => Promise<MediaFileInfo | null>;
  getMediaUrl: (filePath: string) => Promise<string>;
  readSubtitleFile: (filePath: string) => Promise<string>;
  revealInFolder: (filePath: string) => Promise<boolean>;

  // Notifications & UI Prompts
  showMessage: (options: {
    type?: 'info' | 'error' | 'warning' | 'question';
    title?: string;
    message: string;
    detail?: string;
    buttons?: string[];
  }) => Promise<number>;
  showNotification: (options: NativeNotificationOptions) => Promise<boolean>;

  // Power Management (Keep Awake while playing)
  setPlayingState: (isPlaying: boolean) => Promise<void>;

  // Persistence (Store, History, Library Folders)
  getStoreValue: <T = unknown>(key: string, defaultValue?: T) => Promise<T>;
  setStoreValue: <T = unknown>(key: string, value: T) => Promise<void>;
  getWatchHistory: () => Promise<WatchHistoryItem[]>;
  saveWatchHistory: (item: Omit<WatchHistoryItem, 'id'> & { id?: string }) => Promise<WatchHistoryItem>;
  clearWatchHistory: () => Promise<void>;
  deleteWatchHistoryItem: (idOrPath: string) => Promise<void>;

  getLibraryFolders: () => Promise<LibraryFolder[]>;
  addLibraryFolder: (folderPath: string, name?: string) => Promise<LibraryFolder>;
  removeLibraryFolder: (folderId: string) => Promise<void>;

  // Smart Media Library Database & Scanner
  getLibrarySnapshot: () => Promise<LibraryDatabaseSnapshot>;
  upsertLibraryVideos: (videos: LibraryVideoRecord[]) => Promise<LibraryVideoRecord[]>;
  updateLibraryVideo: (videoId: string, updates: Partial<LibraryVideoRecord>) => Promise<LibraryVideoRecord | null>;
  deleteLibraryVideo: (videoId: string) => Promise<boolean>;
  saveLibraryPlayback: (record: PlaybackHistoryRecord) => Promise<PlaybackHistoryRecord | null>;
  deleteLibraryPlayback: (videoId: string) => Promise<boolean>;
  clearLibraryPlayback: () => Promise<boolean>;
  addLibraryFolderAndScan: (folderPath: string, name?: string) => Promise<LibraryFolder>;
  removeLibraryFolderAndUnwatch: (folderId: string) => Promise<boolean>;
  scanLibraryFolderById: (folderId: string) => Promise<LibraryScanProgress | null>;
  scanAllLibraryFolders: () => Promise<boolean>;
  cancelLibraryScan: () => Promise<boolean>;
  saveLibraryThumbnail: (videoId: string, dataUrl: string) => Promise<string | null>;
  deleteLibraryThumbnail: (videoId: string) => Promise<boolean>;
  createLibraryPlaylist: (
    playlist: Omit<LibraryPlaylistRecord, 'id' | 'dateCreated' | 'dateUpdated'>
  ) => Promise<LibraryPlaylistRecord>;
  updateLibraryPlaylist: (
    playlistId: string,
    updates: Partial<Pick<LibraryPlaylistRecord, 'name' | 'description' | 'rulesJson'>>
  ) => Promise<LibraryPlaylistRecord | null>;
  deleteLibraryPlaylist: (playlistId: string) => Promise<boolean>;
  addVideosToLibraryPlaylist: (playlistId: string, videoIds: string[]) => Promise<PlaylistVideoJoinRecord[]>;
  removeVideoFromLibraryPlaylist: (playlistId: string, videoId: string) => Promise<boolean>;
  reorderLibraryPlaylist: (playlistId: string, orderedVideoIds: string[]) => Promise<boolean>;
  onLibraryScanProgress: (callback: (progress: LibraryScanProgress) => void) => () => void;
  onLibraryUpdated: (callback: () => void) => () => void;

  // Media Probing, Remuxing & Transcoding (FFprobe / FFmpeg)
  getFfmpegStatus: (forceRefresh?: boolean) => Promise<FfmpegStatus>;
  probeMediaFile: (filePath: string) => Promise<MediaProbeResult>;
  prepareMediaPlayback: (req: MediaPrepareRequest) => Promise<MediaProcessResult>;
  cancelMediaProcess: (jobId?: string) => Promise<boolean>;
  extractEmbeddedSubtitle: (filePath: string, streamIndex: number) => Promise<ExtractedSubtitleResult>;
  clearMediaCache: () => Promise<{ clearedBytes: number; deletedFiles: number }>;
  onMediaProcessProgress: (callback: (progress: MediaProcessProgress) => void) => () => void;

  // Auto Updater
  checkForUpdates: () => Promise<UpdateStatus>;
  installUpdate: () => Promise<void>;

  // Listeners from Main Process
  onMenuAction: (callback: (action: MenuAction) => void) => () => void;
  onFileOpened: (callback: (filePath: string | string[]) => void) => () => void;
  onUpdateStatus: (callback: (status: UpdateStatus) => void) => () => void;
}
