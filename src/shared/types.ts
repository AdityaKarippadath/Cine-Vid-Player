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

// ============================================================
// Media Probing, Playback Strategy & FFmpeg Pipeline Types
// ============================================================

export type ContainerFormat =
  | 'mkv'
  | 'mp4'
  | 'webm'
  | 'mov'
  | 'avi'
  | 'mpeg-ts'
  | 'unknown';

export type VideoCodecFamily =
  | 'h264'
  | 'hevc'
  | 'av1'
  | 'vp8'
  | 'vp9'
  | 'mpeg4'
  | 'mpeg2'
  | 'unknown';

export type AudioCodecFamily =
  | 'aac'
  | 'mp3'
  | 'opus'
  | 'vorbis'
  | 'ac3'
  | 'eac3'
  | 'dts'
  | 'flac'
  | 'pcm'
  | 'unknown';

export type PlaybackStrategy = 'direct' | 'remux' | 'transcode' | 'audio-only' | 'error';

export type PlaybackCompatibilityMode = 'auto' | 'direct' | 'remux' | 'transcode';

export type MediaErrorCode =
  | 'ffmpeg_missing'
  | 'ffprobe_failed'
  | 'file_not_found'
  | 'access_denied'
  | 'corrupted_file'
  | 'no_playable_stream'
  | 'unsupported_container'
  | 'unsupported_video_codec'
  | 'unsupported_audio_codec'
  | 'invalid_byte_range'
  | 'process_canceled'
  | 'process_failed';

export interface MediaTrackInfo {
  index: number;
  type: 'video' | 'audio' | 'subtitle';
  codecName: string;
  codecLongName?: string;
  profile?: string;
  language?: string;
  title?: string;
  isDefault?: boolean;
  isForced?: boolean;
  // Video fields
  width?: number;
  height?: number;
  fps?: number;
  pixelFormat?: string;
  bitRate?: number;
  // Audio fields
  sampleRate?: number;
  channels?: number;
  channelLayout?: string;
  // Normalized classification
  videoCodecFamily?: VideoCodecFamily;
  audioCodecFamily?: AudioCodecFamily;
  isTextSubtitle?: boolean;
}

export interface MediaProbeResult {
  success: boolean;
  filePath: string;
  fileSize: number;
  container: ContainerFormat;
  formatName?: string;
  formatLongName?: string;
  duration: number;
  bitRate?: number;
  videoTracks: MediaTrackInfo[];
  audioTracks: MediaTrackInfo[];
  subtitleTracks: MediaTrackInfo[];
  errorCode?: MediaErrorCode;
  error?: string;
}

export interface FfmpegStatus {
  available: boolean;
  ffmpegPath?: string;
  ffprobePath?: string;
  source: 'bundled' | 'system' | 'missing';
  version?: string;
  hardwareEncoders: string[];
  hasLibx264: boolean;
  hasLibvpxVp9: boolean;
  hasAac: boolean;
  installInstructions: string;
}

export interface BrowserCodecCapabilities {
  containers: Record<Exclude<ContainerFormat, 'unknown'>, boolean>;
  video: Record<Exclude<VideoCodecFamily, 'unknown'>, boolean>;
  audio: Record<Exclude<AudioCodecFamily, 'unknown'>, boolean>;
}

export interface PlaybackPlan {
  strategy: PlaybackStrategy;
  targetContainer: 'original' | 'mp4' | 'webm';
  copyVideo: boolean;
  copyAudio: boolean;
  transcodeVideoToH264: boolean;
  transcodeAudioToAac: boolean;
  reason: string;
  warnings: string[];
  errorCode?: MediaErrorCode;
  selectedAudioStreamIndex?: number;
}

export interface MediaPrepareRequest {
  jobId: string;
  filePath: string;
  strategy: 'remux' | 'transcode';
  targetContainer?: 'mp4' | 'webm';
  audioStreamIndex?: number | null;
  copyVideo: boolean;
  copyAudio: boolean;
  preferHardwareAccel?: boolean;
  duration?: number;
  compatibilityMode?: PlaybackCompatibilityMode;
}

export interface MediaProcessProgress {
  jobId: string;
  filePath: string;
  strategy: 'remux' | 'transcode';
  stage: string;
  percent: number;
  fps?: number;
  speed?: string;
  currentTimeSec?: number;
  encoder?: string;
}

export interface MediaProcessResult {
  success: boolean;
  jobId: string;
  strategy: 'direct' | 'remux' | 'transcode';
  cached: boolean;
  outputPath?: string;
  mediaUrl?: string;
  outputSize?: number;
  encoderUsed?: string;
  audioMode?: 'copy' | 'aac' | 'none';
  errorCode?: MediaErrorCode;
  error?: string;
  canceled?: boolean;
}

export interface ExtractedSubtitleResult {
  success: boolean;
  streamIndex: number;
  format: 'webvtt';
  vttContent?: string;
  error?: string;
  isBitmapSubtitle?: boolean;
}

