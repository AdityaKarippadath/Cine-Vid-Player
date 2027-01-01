export interface MediaFileInfo {
  name: string;
  path: string;
  extension: string;
  size: number;
  modifiedDate: number;
  mediaUrl?: string; // media:// protocol URL or file path for secure playback
  duration?: number;
  resolution?: string;
  codec?: string;
}

export interface WatchHistoryItem {
  id: string;
  filePath: string;
  title: string;
  position: number; // in seconds
  duration: number; // in seconds
  lastPlayed: number; // timestamp ms
  completed: boolean; // true if played >= completion threshold
  fileSize?: number;
  thumbnailUrl?: string;
}

export interface LibraryFolder {
  id: string;
  path: string;
  name: string;
  addedAt: number;
  fileCount: number;
  lastScanned?: number;
}

// ============================================================
// Smart Media Library Relational Entities
// ============================================================

export type ArtworkPreference = 'generated' | 'external';
export type LibraryViewMode = 'grid' | 'list';
export type LibraryGridSize = 'small' | 'medium' | 'large';
export type PosterAspectRatio = 'poster' | 'landscape';
export type LibrarySortField =
  | 'title'
  | 'dateAdded'
  | 'lastPlayed'
  | 'duration'
  | 'fileSize'
  | 'resolution'
  | 'year'
  | 'rating';
export type SortDirection = 'asc' | 'desc';

export type LibraryNavSection =
  | 'home'
  | 'library'
  | 'continue-watching'
  | 'videos'
  | 'playlists'
  | 'favorites'
  | 'recently-watched';

export interface LibraryVideoRecord {
  id: string;
  filePath: string; // unique normalized path or URL for sample/web media
  mediaUrl: string; // playable media://, https://, or blob:// URL
  fileName: string;
  title: string;
  folderId?: string | null;
  folderPath?: string | null;
  containerFormat: string; // e.g., 'MP4', 'MKV', 'WEBM'
  duration: number; // seconds
  width: number;
  height: number;
  frameRate?: number;
  videoCodec?: string;
  audioCodec?: string;
  fileSize: number; // bytes
  thumbnailPath?: string | null; // local cached thumbnail path or data/blob URL
  posterPath?: string | null; // optional external artwork URL or cached local path
  backdropPath?: string | null; // optional background artwork
  artworkPreference: ArtworkPreference;
  dateAdded: number; // ms timestamp
  lastPlayed?: number | null; // ms timestamp
  isFavorite: boolean;
  isWatched: boolean;
  isMissing?: boolean;
  isSample?: boolean;
  // Optional enriched / manually edited metadata
  year?: number | null;
  overview?: string | null;
  genres?: string[];
  rating?: number | null; // 0-10
  cast?: string[];
  tmdbId?: number | null;
  metadataSource?: 'local' | 'tmdb' | 'manual';
  thumbnailError?: boolean;
}

export interface PlaybackHistoryRecord {
  id: string;
  videoId: string;
  playbackPosition: number; // seconds
  duration: number; // seconds
  watchedSeconds: number; // accumulated real playback seconds to prevent accidental-seek completion
  completionStatus: 'unwatched' | 'in-progress' | 'completed';
  lastUpdated: number; // ms timestamp
}

export type SmartRuleField =
  | 'duration'
  | 'resolution'
  | 'format'
  | 'watched'
  | 'dateAdded'
  | 'lastPlayed'
  | 'fileSize'
  | 'folder'
  | 'favorite'
  | 'title';

export type SmartRuleOperator =
  | 'equals'
  | 'notEquals'
  | 'gt'
  | 'lt'
  | 'gte'
  | 'lte'
  | 'contains'
  | 'withinDays'
  | 'isEmpty';

export interface SmartPlaylistCondition {
  id: string;
  field: SmartRuleField;
  operator: SmartRuleOperator;
  value: string | number | boolean;
}

export interface SmartPlaylistRules {
  matchMode: 'all' | 'any';
  conditions: SmartPlaylistCondition[];
  sortBy: LibrarySortField;
  sortDirection: SortDirection;
  limit?: number;
  builtInKey?: BuiltInSmartPlaylistKey;
}

export type BuiltInSmartPlaylistKey =
  | 'recently-added'
  | 'recently-played'
  | 'continue-watching'
  | 'recently-completed'
  | 'never-watched'
  | 'long-videos'
  | 'short-videos'
  | '4k-videos'
  | '1080p-videos'
  | 'large-files'
  | 'favorites';

export type PlaylistType = 'manual' | 'smart-builtin' | 'smart-custom';

export interface LibraryPlaylistRecord {
  id: string;
  name: string;
  description?: string;
  playlistType: PlaylistType;
  rulesJson?: string | null; // serialized SmartPlaylistRules for smart playlists
  dateCreated: number;
  dateUpdated: number;
}

export interface PlaylistVideoJoinRecord {
  id: string;
  playlistId: string;
  videoId: string;
  sortOrder: number;
}

export interface LibraryDatabaseSnapshot {
  schemaVersion: number;
  videos: LibraryVideoRecord[];
  playbackHistory: PlaybackHistoryRecord[];
  folders: LibraryFolder[];
  playlists: LibraryPlaylistRecord[];
  playlistVideos: PlaylistVideoJoinRecord[];
}

export interface LibraryScanProgress {
  isScanning: boolean;
  folderId?: string;
  currentFolder: string;
  filesDiscovered: number;
  filesProcessed: number;
  filesRemaining: number;
  addedCount: number;
  updatedCount: number;
  missingCount: number;
  errors: Array<{ filePath: string; message: string }>;
  canceled?: boolean;
  completed?: boolean;
}

export interface LibrarySettings {
  autoScan: boolean;
  scanIntervalMinutes: number;
  thumbnailQuality: 'low' | 'medium' | 'high';
  maxConcurrentThumbnailJobs: number;
  resumeConfirmation: boolean;
  completionThresholdPercent: number; // 80 - 98, default 90
  autoMarkWatched: boolean;
  gridSize: LibraryGridSize;
  posterAspectRatio: PosterAspectRatio;
  defaultSortField: LibrarySortField;
  defaultSortDirection: SortDirection;
  defaultViewMode: LibraryViewMode;
  metadataProvider: 'none' | 'tmdb';
  tmdbApiKey: string;
  defaultArtworkPreference: ArtworkPreference;
}

export interface TmdbSearchResult {
  tmdbId: number;
  title: string;
  year?: number;
  overview: string;
  posterUrl?: string;
  backdropUrl?: string;
  genres: string[];
  rating?: number;
  cast: string[];
  mediaType: 'movie' | 'tv';
}

export interface WindowState {
  width: number;
  height: number;
  x?: number;
  y?: number;
  isMaximized: boolean;
  isFullScreen: boolean;
}

export interface AppInfo {
  name: string;
  version: string;
  platform: 'win32' | 'darwin' | 'linux' | 'other';
  isPackaged: boolean;
  electronVersion: string;
  chromeVersion: string;
  nodeVersion: string;
  userDataPath: string;
}

export interface NativeNotificationOptions {
  title: string;
  body: string;
  silent?: boolean;
  icon?: string;
}

export interface DialogFilter {
  name: string;
  extensions: string[];
}

export interface OpenFileDialogResult {
  canceled: boolean;
  filePaths: string[];
  files: MediaFileInfo[];
}

export interface OpenFolderDialogResult {
  canceled: boolean;
  folderPath?: string;
  folderName?: string;
  files: MediaFileInfo[];
}

export interface DirectoryScanResult {
  success: boolean;
  folderPath: string;
  files: MediaFileInfo[];
  error?: string;
}

export type MenuAction =
  | 'open-file'
  | 'open-folder'
  | 'play-pause'
  | 'stop'
  | 'next'
  | 'prev'
  | 'seek-forward'
  | 'seek-backward'
  | 'volume-up'
  | 'volume-down'
  | 'mute'
  | 'toggle-fullscreen'
  | 'toggle-pip'
  | 'toggle-always-on-top'
  | 'open-settings'
  | 'open-shortcuts'
  | 'open-equalizer'
  | 'open-playlist'
  | 'open-bookmarks'
  | 'take-screenshot'
  | 'about';

export interface UpdateStatus {
  status: 'checking' | 'available' | 'not-available' | 'downloading' | 'downloaded' | 'error';
  version?: string;
  releaseNotes?: string;
  progress?: number;
  error?: string;
}
