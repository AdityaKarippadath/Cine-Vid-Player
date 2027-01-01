import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  Home,
  Library,
  Clock,
  Film,
  ListVideo,
  Heart,
  History,
  Settings,
  Search,
  LayoutGrid,
  List,
  FolderPlus,
  FolderOpen,
  Upload,
  Play,
  RotateCcw,
  RefreshCw,
  ArrowUpDown,
  Menu,
  X,
  PanelLeftClose,
  PanelLeftOpen,
  Sparkles,
  Trash2,
  Folder,
  Keyboard
} from 'lucide-react';
import {
  LibraryFolder,
  LibraryGridSize,
  LibraryNavSection,
  LibraryPlaylistRecord,
  LibraryScanProgress,
  LibrarySettings,
  LibrarySortField,
  LibraryVideoRecord,
  LibraryViewMode,
  PlaybackHistoryRecord,
  PlaylistVideoJoinRecord,
  SortDirection
} from '../../shared/types';
import {
  evaluateSmartPlaylist,
  getPreferredArtwork,
  getResolutionBadge,
  sortLibraryVideos
} from '../../utils/smartPlaylists';
import { formatTime } from '../../utils/formatTime';
import { isElectron, openNativeVideoFiles, openNativeFolder } from '../../services/electronService';
import { PlaylistItem } from '../../types';
import { VideoCard } from './VideoCard';
import { VideoContextMenu } from './VideoContextMenu';
import { ScanProgressBar } from './ScanProgressBar';
import { PlaylistsView } from './PlaylistsView';

interface SmartLibraryViewProps {
  activeSection: LibraryNavSection;
  onSelectSection: (section: LibraryNavSection) => void;
  videos: LibraryVideoRecord[];
  playbackHistory: PlaybackHistoryRecord[];
  historyMap: Map<string, PlaybackHistoryRecord>;
  folders: LibraryFolder[];
  playlists: LibraryPlaylistRecord[];
  playlistVideos: PlaylistVideoJoinRecord[];
  scanProgress: LibraryScanProgress | null;
  isLoading: boolean;
  error: string | null;
  settings: LibrarySettings;
  onUpdateSettings: (patch: Partial<LibrarySettings>) => void;
  onPlayVideo: (video: LibraryVideoRecord, resume?: boolean, queue?: LibraryVideoRecord[], shuffle?: boolean) => void;
  onOpenFiles: (files: FileList) => void;
  onAddNativeItems: (items: PlaylistItem[]) => void;
  onAddFolder: (folderPath: string, name?: string) => Promise<LibraryFolder>;
  onScanAll: () => Promise<void>;
  onCancelScan: () => Promise<void>;
  onDismissScanProgress: () => void;
  onToggleFavorite: (videoId: string) => void;
  onSetWatched: (videoId: string, watched: boolean) => void;
  onDeleteVideo: (videoId: string) => void;
  onDeletePlayback: (videoId: string) => void;
  onClearPlayback: () => void;
  onEditMetadata: (video: LibraryVideoRecord) => void;
  onRevealInFolder: (filePath: string) => void;
  onCreatePlaylist: (
    playlist: Omit<LibraryPlaylistRecord, 'id' | 'dateCreated' | 'dateUpdated'>
  ) => Promise<LibraryPlaylistRecord>;
  onUpdatePlaylist: (
    id: string,
    updates: Partial<Pick<LibraryPlaylistRecord, 'name' | 'description' | 'rulesJson'>>
  ) => Promise<unknown>;
  onDeletePlaylist: (id: string) => Promise<void>;
  onAddToPlaylist: (playlistId: string, videoIds: string[]) => Promise<unknown>;
  onRemoveFromPlaylist: (playlistId: string, videoId: string) => Promise<void>;
  onReorderPlaylist: (playlistId: string, orderedVideoIds: string[]) => Promise<void>;
  onSeedSamples: () => Promise<void>;
  onOpenSettings: () => void;
  onOpenShortcuts: () => void;
}

const NAV_ITEMS: Array<{ id: LibraryNavSection; label: string; icon: React.ReactNode }> = [
  { id: 'home', label: 'Home', icon: <Home className="w-4 h-4" /> },
  { id: 'library', label: 'Media Library', icon: <Library className="w-4 h-4" /> },
  { id: 'continue-watching', label: 'Continue Watching', icon: <Clock className="w-4 h-4" /> },
  { id: 'videos', label: 'Videos', icon: <Film className="w-4 h-4" /> },
  { id: 'playlists', label: 'Playlists', icon: <ListVideo className="w-4 h-4" /> },
  { id: 'favorites', label: 'Favorites', icon: <Heart className="w-4 h-4" /> },
  { id: 'recently-watched', label: 'Recently Watched', icon: <History className="w-4 h-4" /> }
];

const GRID_COLUMNS_CLASS: Record<LibraryGridSize, string> = {
  small: 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6',
  medium: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5',
  large: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-2 xl:grid-cols-3'
};

export const SmartLibraryView: React.FC<SmartLibraryViewProps> = ({
  activeSection,
  onSelectSection,
  videos,
  playbackHistory,
  historyMap,
  folders,
  playlists,
  playlistVideos,
  scanProgress,
  isLoading,
  error,
  settings,
  onUpdateSettings,
  onPlayVideo,
  onOpenFiles,
  onAddNativeItems,
  onAddFolder,
  onScanAll,
  onCancelScan,
  onDismissScanProgress,
  onToggleFavorite,
  onSetWatched,
  onDeleteVideo,
  onDeletePlayback,
  onClearPlayback,
  onEditMetadata,
  onRevealInFolder,
  onCreatePlaylist,
  onUpdatePlaylist,
  onDeletePlaylist,
  onAddToPlaylist,
  onRemoveFromPlaylist,
  onReorderPlaylist,
  onSeedSamples,
  onOpenSettings,
  onOpenShortcuts
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  // Search (debounced), filters, sort, pagination
  const [rawSearch, setRawSearch] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [resolutionFilter, setResolutionFilter] = useState<string>('all');
  const [formatFilter, setFormatFilter] = useState<string>('all');
  const [folderFilter, setFolderFilter] = useState<string>('all');
  const [watchedFilter, setWatchedFilter] = useState<'all' | 'watched' | 'unwatched'>('all');
  const [sortBy, setSortBy] = useState<LibrarySortField>(settings.defaultSortField || 'dateAdded');
  const [sortDir, setSortDir] = useState<SortDirection>(settings.defaultSortDirection || 'desc');
  const [viewMode, setViewMode] = useState<LibraryViewMode>(settings.defaultViewMode || 'grid');
  const [visibleLimit, setVisibleLimit] = useState(40);

  // Context menu state
  const [contextMenu, setContextMenu] = useState<{
    video: LibraryVideoRecord;
    position: { x: number; y: number };
  } | null>(null);

  // Sync defaults if changed in settings
  useEffect(() => {
    setViewMode(settings.defaultViewMode || 'grid');
  }, [settings.defaultViewMode]);

  useEffect(() => {
    setSortBy(settings.defaultSortField || 'dateAdded');
    setSortDir(settings.defaultSortDirection || 'desc');
  }, [settings.defaultSortField, settings.defaultSortDirection]);

  // Debounce search query
  useEffect(() => {
    const t = setTimeout(() => setSearchQuery(rawSearch.trim().toLowerCase()), 180);
    return () => clearTimeout(t);
  }, [rawSearch]);

  // Reset pagination when filters change
  useEffect(() => {
    setVisibleLimit(40);
  }, [activeSection, searchQuery, resolutionFilter, formatFilter, folderFilter, watchedFilter]);

  const manualPlaylists = useMemo(
    () => playlists.filter((p) => p.playlistType === 'manual'),
    [playlists]
  );

  const continueWatchingVideos = useMemo(
    () =>
      evaluateSmartPlaylist(videos, playbackHistory, {
        matchMode: 'all',
        conditions: [],
        sortBy: 'lastPlayed',
        sortDirection: 'desc',
        builtInKey: 'continue-watching'
      }),
    [videos, playbackHistory]
  );

  const recentlyAddedVideos = useMemo(
    () => sortLibraryVideos(videos.filter((v) => !v.isMissing), 'dateAdded', 'desc').slice(0, 12),
    [videos]
  );

  const recentlyWatchedVideos = useMemo(
    () =>
      sortLibraryVideos(
        videos.filter((v) => !v.isMissing && (v.lastPlayed || historyMap.has(v.id))),
        'lastPlayed',
        'desc'
      ),
    [videos, historyMap]
  );

  const favoriteVideos = useMemo(
    () => videos.filter((v) => !v.isMissing && v.isFavorite),
    [videos]
  );

  // Featured hero item: prefers Continue Watching -> Recently Added with artwork
  const featuredVideo = useMemo(() => {
    if (continueWatchingVideos.length > 0) return continueWatchingVideos[0];
    const withArt = recentlyAddedVideos.find((v) => Boolean(getPreferredArtwork(v, settings.defaultArtworkPreference)));
    return withArt || recentlyAddedVideos[0] || videos[0] || null;
  }, [continueWatchingVideos, recentlyAddedVideos, videos, settings.defaultArtworkPreference]);

  // Available formats for filter dropdown
  const availableFormats = useMemo(() => {
    const set = new Set<string>();
    for (const v of videos) {
      if (v.containerFormat) set.add(v.containerFormat.toUpperCase());
    }
    return Array.from(set).sort();
  }, [videos]);

  // Main filtered + sorted list for current section
  const displayedVideos = useMemo(() => {
    let base: LibraryVideoRecord[];
    switch (activeSection) {
      case 'continue-watching':
        base = continueWatchingVideos;
        break;
      case 'favorites':
        base = favoriteVideos;
        break;
      case 'recently-watched':
        base = recentlyWatchedVideos;
        break;
      case 'library':
      case 'videos':
      default:
        base = videos;
        break;
    }

    const filtered = base.filter((v) => {
      if (searchQuery) {
        const hay = `${v.title} ${v.fileName} ${(v.genres || []).join(' ')} ${v.containerFormat}`.toLowerCase();
        if (!hay.includes(searchQuery)) return false;
      }
      if (resolutionFilter !== 'all') {
        const badge = getResolutionBadge(v.width, v.height) || 'SD';
        if (badge !== resolutionFilter) return false;
      }
      if (formatFilter !== 'all' && v.containerFormat.toUpperCase() !== formatFilter) {
        return false;
      }
      if (folderFilter !== 'all' && v.folderId !== folderFilter) {
        return false;
      }
      if (watchedFilter === 'watched' && !v.isWatched) return false;
      if (watchedFilter === 'unwatched' && v.isWatched) return false;
      return true;
    });

    if (activeSection === 'continue-watching' || activeSection === 'recently-watched') {
      return sortBy === 'dateAdded' ? filtered : sortLibraryVideos(filtered, sortBy, sortDir);
    }
    return sortLibraryVideos(filtered, sortBy, sortDir);
  }, [
    activeSection,
    videos,
    continueWatchingVideos,
    favoriteVideos,
    recentlyWatchedVideos,
    searchQuery,
    resolutionFilter,
    formatFilter,
    folderFilter,
    watchedFilter,
    sortBy,
    sortDir
  ]);

  const handleOpenContextMenu = (e: React.MouseEvent, video: LibraryVideoRecord) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenu({
      video,
      position: { x: e.clientX, y: e.clientY }
    });
  };

  const handleOpenMore = (rect: DOMRect, video: LibraryVideoRecord) => {
    setContextMenu({
      video,
      position: { x: rect.left - 180, y: rect.bottom + 4 }
    });
  };

  const handleNativeOpenFiles = async () => {
    if (isElectron()) {
      const items = await openNativeVideoFiles();
      if (items.length > 0) onAddNativeItems(items);
    } else {
      fileInputRef.current?.click();
    }
  };

  const handleNativeAddFolder = async () => {
    if (isElectron()) {
      const res = await openNativeFolder();
      if (res.folder?.path) {
        await onAddFolder(res.folder.path, res.folder.name);
      }
    } else {
      fileInputRef.current?.click();
    }
  };

  // Drag-and-drop import handler
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    if (!isDragging) setIsDragging(true);
  };
  const handleDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget === e.target) setIsDragging(false);
  };
  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onOpenFiles(e.dataTransfer.files);
    }
  };

  const renderSidebarContent = (isMobile = false) => (
    <div className="flex flex-col h-full bg-[#0a0b0e] border-r border-white/5 select-none">
      {/* Sidebar header */}
      <div className="flex items-center justify-between px-3.5 py-3.5 border-b border-white/5">
        {(!sidebarCollapsed || isMobile) && (
          <span className="text-[11px] font-bold uppercase tracking-widest text-gray-400">
            Library
          </span>
        )}
        {isMobile ? (
          <button
            type="button"
            aria-label="Close navigation menu"
            onClick={() => setMobileDrawerOpen(false)}
            className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        ) : (
          <button
            type="button"
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            onClick={() => setSidebarCollapsed((c) => !c)}
            className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-white/10 transition-colors"
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="w-4 h-4" />
            ) : (
              <PanelLeftClose className="w-4 h-4" />
            )}
          </button>
        )}
      </div>

      {/* Navigation Links */}
      <nav className="flex-1 p-2 space-y-1 overflow-y-auto" aria-label="Media library navigation">
        {NAV_ITEMS.map((item) => {
          const isActive = activeSection === item.id;
          const badgeCount =
            item.id === 'continue-watching'
              ? continueWatchingVideos.length
              : item.id === 'favorites'
                ? favoriteVideos.length
                : item.id === 'library'
                  ? videos.length
                  : 0;

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectSection(item.id);
                setMobileDrawerOpen(false);
              }}
              title={sidebarCollapsed && !isMobile ? item.label : undefined}
              className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs font-medium transition-colors ${
                isActive
                  ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/25'
                  : 'text-gray-400 hover:text-white hover:bg-white/5 border border-transparent'
              }`}
            >
              <span className={isActive ? 'text-cyan-400' : 'text-gray-500'}>{item.icon}</span>
              {(!sidebarCollapsed || isMobile) && (
                <>
                  <span className="flex-1 text-left truncate">{item.label}</span>
                  {badgeCount > 0 && (
                    <span className="text-[10px] font-mono-time text-gray-500">{badgeCount}</span>
                  )}
                </>
              )}
            </button>
          );
        })}

        {/* Folders quick section */}
        {(!sidebarCollapsed || isMobile) && folders.length > 0 && (
          <div className="pt-4 mt-3 border-t border-white/5 space-y-1">
            <div className="px-3 text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1">
              Folders
            </div>
            {folders.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => {
                  setFolderFilter(f.id);
                  onSelectSection('library');
                  setMobileDrawerOpen(false);
                }}
                className={`w-full flex items-center gap-2.5 px-3 py-1.5 rounded-lg text-[11px] transition-colors ${
                  folderFilter === f.id && activeSection === 'library'
                    ? 'bg-white/10 text-white'
                    : 'text-gray-400 hover:text-white hover:bg-white/5'
                }`}
              >
                <Folder className="w-3.5 h-3.5 text-cyan-500/70 shrink-0" />
                <span className="truncate flex-1 text-left">{f.name}</span>
                <span className="font-mono-time text-[10px] text-gray-500">{f.fileCount}</span>
              </button>
            ))}
          </div>
        )}
      </nav>

      {/* Bottom quick actions */}
      <div className="p-2 border-t border-white/5 space-y-1">
        <button
          type="button"
          onClick={() => {
            onOpenShortcuts();
            setMobileDrawerOpen(false);
          }}
          title="Keyboard Shortcuts"
          className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs text-gray-400 hover:text-white hover:bg-white/5 transition-colors"
        >
          <Keyboard className="w-4 h-4 text-gray-500" />
          {(!sidebarCollapsed || isMobile) && <span>Shortcuts</span>}
        </button>
        <button
          type="button"
          onClick={() => {
            onOpenSettings();
            setMobileDrawerOpen(false);
          }}
          title="Settings"
          className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs text-gray-400 hover:text-white hover:bg-white/5 transition-colors"
        >
          <Settings className="w-4 h-4 text-gray-500" />
          {(!sidebarCollapsed || isMobile) && <span>Settings</span>}
        </button>
      </div>
    </div>
  );

  const featuredArt = featuredVideo
    ? getPreferredArtwork(featuredVideo, settings.defaultArtworkPreference) || featuredVideo.backdropPath
    : null;
  const featuredHistory = featuredVideo ? historyMap.get(featuredVideo.id) : undefined;
  const featuredHasResume = Boolean(
    featuredVideo &&
      !featuredVideo.isWatched &&
      featuredHistory &&
      featuredHistory.completionStatus === 'in-progress' &&
      featuredHistory.playbackPosition >= 2
  );

  const sectionTitleMap: Record<LibraryNavSection, string> = {
    home: 'Home',
    library: 'Media Library',
    'continue-watching': 'Continue Watching',
    videos: 'All Videos',
    playlists: 'Playlists',
    favorites: 'Favorites',
    'recently-watched': 'Recently Watched'
  };

  return (
    <div
      className="flex-1 flex min-h-0 bg-[#050505] relative overflow-hidden"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Hidden local file input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="video/*,.mkv,.avi,.mov,.wmv,.flv,.webm,.m4v,.ts,.srt,.vtt,.ass,.ssa"
        multiple
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onOpenFiles(e.target.files);
            e.target.value = '';
          }
        }}
        className="hidden"
      />

      {/* Drag & drop overlay */}
      {isDragging && (
        <div className="absolute inset-0 z-40 bg-black/80 backdrop-blur-md border-2 border-dashed border-cyan-400 flex flex-col items-center justify-center gap-3 pointer-events-none">
          <Upload className="w-12 h-12 text-cyan-400" />
          <p className="text-lg font-bold text-white">Drop videos to add &amp; play</p>
          <p className="text-xs text-gray-400">Supports MP4, MKV, WebM, MOV, AVI, and external subtitles</p>
        </div>
      )}

      {/* Desktop Sidebar */}
      <aside className={`hidden md:block shrink-0 transition-all duration-200 ${sidebarCollapsed ? 'w-[60px]' : 'w-[228px]'}`}>
        {renderSidebarContent(false)}
      </aside>

      {/* Mobile Drawer */}
      {mobileDrawerOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div className="w-[248px] h-full shadow-2xl">{renderSidebarContent(true)}</div>
          <div
            className="flex-1 bg-black/70 backdrop-blur-xs"
            onClick={() => setMobileDrawerOpen(false)}
          />
        </div>
      )}

      {/* Main Content Area */}
      <main className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
        {/* Top Action Toolbar */}
        <header className="shrink-0 flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 py-3 bg-[#0a0b0e]/90 border-b border-white/5 backdrop-blur-md">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileDrawerOpen(true)}
              className="md:hidden p-2 rounded-lg text-gray-300 hover:text-white hover:bg-white/10"
            >
              <Menu className="w-4 h-4" />
            </button>
            <h1 className="text-base sm:text-lg font-bold text-white tracking-tight truncate">
              {sectionTitleMap[activeSection]}
            </h1>
          </div>

          <div className="flex items-center gap-2 flex-1 sm:flex-initial justify-end">
            {/* Global Search Bar */}
            {activeSection !== 'playlists' && (
              <div className="relative flex-1 sm:flex-initial sm:w-64 max-w-xs">
                <Search className="w-3.5 h-3.5 text-gray-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={rawSearch}
                  onChange={(e) => {
                    setRawSearch(e.target.value);
                    if (activeSection === 'home' && e.target.value.trim()) {
                      onSelectSection('library');
                    }
                  }}
                  placeholder="Search library..."
                  aria-label="Search library"
                  className="w-full bg-[#12141a] border border-white/10 rounded-lg pl-8 pr-3 py-1.5 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-cyan-500/60"
                />
              </div>
            )}

            {isElectron() && (
              <>
                <button
                  type="button"
                  onClick={handleNativeAddFolder}
                  title="Add Library Folder"
                  className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-gray-200 flex items-center gap-1.5 whitespace-nowrap"
                >
                  <FolderPlus className="w-3.5 h-3.5 text-cyan-400" />
                  <span className="hidden lg:inline">Add Folder</span>
                </button>
                <button
                  type="button"
                  onClick={() => onScanAll()}
                  title="Rescan all library folders"
                  className="p-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-gray-300 hover:text-white"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${scanProgress?.isScanning ? 'animate-spin text-cyan-400' : ''}`} />
                </button>
              </>
            )}

            <button
              type="button"
              onClick={handleNativeOpenFiles}
              className="px-3 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-black text-xs font-bold flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Open Video</span>
            </button>
          </div>
        </header>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto pb-12">
          <ScanProgressBar
            progress={scanProgress}
            onCancel={onCancelScan}
            onDismiss={onDismissScanProgress}
          />

          {error && (
            <div className="mx-4 sm:mx-6 mt-4 p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-300">
              {error}
            </div>
          )}

          {/* PLAYLISTS SECTION */}
          {activeSection === 'playlists' ? (
            <PlaylistsView
              playlists={playlists}
              playlistVideos={playlistVideos}
              videos={videos}
              playbackHistory={playbackHistory}
              historyMap={historyMap}
              settings={settings}
              onPlayQueue={(queue, shuffle, startVideo) => {
                const start = startVideo || (shuffle ? queue[Math.floor(Math.random() * queue.length)] : queue[0]);
                if (start) onPlayVideo(start, false, queue, shuffle);
              }}
              onToggleFavorite={onToggleFavorite}
              onOpenContextMenu={handleOpenContextMenu}
              onOpenMore={handleOpenMore}
              onCreatePlaylist={onCreatePlaylist}
              onUpdatePlaylist={onUpdatePlaylist}
              onDeletePlaylist={onDeletePlaylist}
              onAddToPlaylist={onAddToPlaylist}
              onRemoveFromPlaylist={onRemoveFromPlaylist}
              onReorderPlaylist={onReorderPlaylist}
            />
          ) : isLoading ? (
            /* Skeleton loading */
            <div className="p-4 sm:p-6 space-y-6">
              <div className="h-56 sm:h-72 rounded-2xl bg-white/[0.04] animate-pulse" />
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {[1, 2, 3, 4].map((k) => (
                  <div key={k} className="aspect-video rounded-xl bg-white/[0.04] animate-pulse" />
                ))}
              </div>
            </div>
          ) : videos.length === 0 ? (
            /* Empty library state */
            <div className="flex flex-col items-center justify-center text-center px-6 py-24 space-y-4">
              <div className="w-16 h-16 rounded-2xl bg-cyan-500/10 border border-cyan-500/20 flex items-center justify-center">
                <Film className="w-8 h-8 text-cyan-400" />
              </div>
              <div className="space-y-1 max-w-md">
                <h2 className="text-xl font-bold text-white">Your Smart Media Library is Empty</h2>
                <p className="text-xs text-gray-400 leading-relaxed">
                  Drop local video files anywhere in this window, add a folder to index recursively, or explore with open-source sample movies.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={handleNativeOpenFiles}
                  className="px-4 py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-black text-xs font-bold flex items-center gap-2"
                >
                  <FolderOpen className="w-4 h-4" />
                  Add Local Videos
                </button>
                <button
                  type="button"
                  onClick={onSeedSamples}
                  className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-semibold flex items-center gap-2"
                >
                  <Sparkles className="w-4 h-4 text-cyan-400" />
                  Load Sample Movies
                </button>
              </div>
            </div>
          ) : activeSection === 'home' ? (
            /* HOME: Cinematic Featured Hero + Horizontal Curated Rows */
            <div className="p-4 sm:p-6 space-y-8">
              {/* Featured Hero */}
              {featuredVideo && (
                <section className="relative rounded-2xl overflow-hidden bg-[#101114] border border-white/10 min-h-[260px] sm:min-h-[340px] flex items-end">
                  {featuredArt ? (
                    <img
                      src={featuredArt}
                      alt={featuredVideo.title}
                      className="absolute inset-0 w-full h-full object-cover opacity-55"
                    />
                  ) : (
                    <div className="absolute inset-0 bg-gradient-to-br from-[#0e1b26] via-[#0a0c12] to-[#050505]" />
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-[#050505] via-[#050505]/65 to-transparent" />
                  <div className="absolute inset-0 bg-gradient-to-r from-[#050505]/95 via-[#050505]/45 to-transparent" />

                  <div className="relative z-10 p-6 sm:p-8 max-w-2xl space-y-3">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono-time text-cyan-300">
                      <span className="uppercase tracking-widest font-bold">
                        {featuredHasResume ? 'Continue Watching' : 'Featured in Library'}
                      </span>
                      {getResolutionBadge(featuredVideo.width, featuredVideo.height) && (
                        <>
                          <span className="text-gray-500">•</span>
                          <span>{getResolutionBadge(featuredVideo.width, featuredVideo.height)}</span>
                        </>
                      )}
                      {featuredVideo.year && (
                        <>
                          <span className="text-gray-500">•</span>
                          <span className="text-gray-300">{featuredVideo.year}</span>
                        </>
                      )}
                      {featuredVideo.duration > 0 && (
                        <>
                          <span className="text-gray-500">•</span>
                          <span className="text-gray-300">
                            {formatTime(featuredVideo.duration, featuredVideo.duration >= 3600)}
                          </span>
                        </>
                      )}
                    </div>

                    <h2 className="text-2xl sm:text-4xl font-bold text-white tracking-tight leading-tight">
                      {featuredVideo.title}
                    </h2>

                    {featuredVideo.overview && (
                      <p className="text-xs sm:text-sm text-gray-300 line-clamp-2 max-w-xl leading-relaxed">
                        {featuredVideo.overview}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-2.5 pt-1">
                      <button
                        type="button"
                        onClick={() => onPlayVideo(featuredVideo, featuredHasResume)}
                        className="px-5 py-2.5 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-black text-xs font-bold flex items-center gap-2 shadow-lg shadow-cyan-500/20 transition-colors"
                      >
                        <Play className="w-4 h-4 fill-black" />
                        <span>
                          {featuredHasResume && featuredHistory
                            ? `Resume ${formatTime(featuredHistory.playbackPosition, featuredVideo.duration >= 3600)}`
                            : 'Play Now'}
                        </span>
                      </button>

                      {featuredHasResume && (
                        <button
                          type="button"
                          onClick={() => onPlayVideo(featuredVideo, false)}
                          className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-semibold flex items-center gap-2 backdrop-blur-md transition-colors"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Start Over</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => onToggleFavorite(featuredVideo.id)}
                        className={`p-2.5 rounded-xl backdrop-blur-md border transition-colors ${
                          featuredVideo.isFavorite
                            ? 'bg-rose-500/20 border-rose-500/40 text-rose-300'
                            : 'bg-white/10 border-white/10 text-gray-200 hover:text-white'
                        }`}
                        aria-label={featuredVideo.isFavorite ? 'Remove from favorites' : 'Add to favorites'}
                      >
                        <Heart className={`w-4 h-4 ${featuredVideo.isFavorite ? 'fill-rose-400' : ''}`} />
                      </button>
                    </div>
                  </div>
                </section>
              )}

              {/* Continue Watching Row */}
              {continueWatchingVideos.length > 0 && (
                <section className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-white">Continue Watching</h3>
                    <button
                      type="button"
                      onClick={() => onSelectSection('continue-watching')}
                      className="text-xs text-cyan-400 hover:text-cyan-300 font-medium"
                    >
                      View all
                    </button>
                  </div>
                  <div className={`grid gap-4 ${GRID_COLUMNS_CLASS[settings.gridSize || 'medium']}`}>
                    {continueWatchingVideos.slice(0, 6).map((v) => (
                      <VideoCard
                        key={v.id}
                        video={v}
                        history={historyMap.get(v.id)}
                        viewMode="grid"
                        aspectRatio={settings.posterAspectRatio}
                        artworkPreference={settings.defaultArtworkPreference}
                        showWatchedDate
                        onPlay={(vid, resume) => onPlayVideo(vid, resume)}
                        onToggleFavorite={onToggleFavorite}
                        onOpenContextMenu={handleOpenContextMenu}
                        onOpenMore={handleOpenMore}
                      />
                    ))}
                  </div>
                </section>
              )}

              {/* Recently Added Row */}
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-white">Recently Added</h3>
                  <button
                    type="button"
                    onClick={() => onSelectSection('library')}
                    className="text-xs text-cyan-400 hover:text-cyan-300 font-medium"
                  >
                    Browse library ({videos.length})
                  </button>
                </div>
                <div className={`grid gap-4 ${GRID_COLUMNS_CLASS[settings.gridSize || 'medium']}`}>
                  {recentlyAddedVideos.slice(0, 8).map((v) => (
                    <VideoCard
                      key={v.id}
                      video={v}
                      history={historyMap.get(v.id)}
                      viewMode="grid"
                      aspectRatio={settings.posterAspectRatio}
                      artworkPreference={settings.defaultArtworkPreference}
                      onPlay={(vid, resume) => onPlayVideo(vid, resume)}
                      onToggleFavorite={onToggleFavorite}
                      onOpenContextMenu={handleOpenContextMenu}
                      onOpenMore={handleOpenMore}
                    />
                  ))}
                </div>
              </section>

              {/* Recently Watched Row */}
              {recentlyWatchedVideos.length > 0 && (
                <section className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-white">Recently Watched</h3>
                    <button
                      type="button"
                      onClick={() => onSelectSection('recently-watched')}
                      className="text-xs text-cyan-400 hover:text-cyan-300 font-medium"
                    >
                      View history
                    </button>
                  </div>
                  <div className={`grid gap-4 ${GRID_COLUMNS_CLASS[settings.gridSize || 'medium']}`}>
                    {recentlyWatchedVideos.slice(0, 4).map((v) => (
                      <VideoCard
                        key={v.id}
                        video={v}
                        history={historyMap.get(v.id)}
                        viewMode="grid"
                        aspectRatio={settings.posterAspectRatio}
                        artworkPreference={settings.defaultArtworkPreference}
                        showWatchedDate
                        onPlay={(vid, resume) => onPlayVideo(vid, resume)}
                        onToggleFavorite={onToggleFavorite}
                        onOpenContextMenu={handleOpenContextMenu}
                        onOpenMore={handleOpenMore}
                      />
                    ))}
                  </div>
                </section>
              )}
            </div>
          ) : (
            /* LIBRARY / VIDEOS / CONTINUE WATCHING / FAVORITES / RECENTLY WATCHED */
            <div className="p-4 sm:p-6 space-y-5">
              {/* Filter & Control Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 p-2.5 rounded-xl bg-[#101114] border border-white/5">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <select
                    aria-label="Filter by resolution"
                    value={resolutionFilter}
                    onChange={(e) => setResolutionFilter(e.target.value)}
                    className="bg-black/60 border border-white/10 rounded-lg px-2.5 py-1.5 text-gray-200 focus:outline-none focus:border-cyan-500"
                  >
                    <option value="all">All Resolutions</option>
                    <option value="4K">4K</option>
                    <option value="1440p">1440p</option>
                    <option value="1080p">1080p</option>
                    <option value="720p">720p</option>
                    <option value="SD">SD</option>
                  </select>

                  <select
                    aria-label="Filter by format"
                    value={formatFilter}
                    onChange={(e) => setFormatFilter(e.target.value)}
                    className="bg-black/60 border border-white/10 rounded-lg px-2.5 py-1.5 text-gray-200 focus:outline-none focus:border-cyan-500"
                  >
                    <option value="all">All Formats</option>
                    {availableFormats.map((fmt) => (
                      <option key={fmt} value={fmt}>
                        {fmt}
                      </option>
                    ))}
                  </select>

                  {folders.length > 0 && (
                    <select
                      aria-label="Filter by folder"
                      value={folderFilter}
                      onChange={(e) => setFolderFilter(e.target.value)}
                      className="bg-black/60 border border-white/10 rounded-lg px-2.5 py-1.5 text-gray-200 focus:outline-none focus:border-cyan-500"
                    >
                      <option value="all">All Folders</option>
                      {folders.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name}
                        </option>
                      ))}
                    </select>
                  )}

                  <select
                    aria-label="Filter by watched status"
                    value={watchedFilter}
                    onChange={(e) => setWatchedFilter(e.target.value as 'all' | 'watched' | 'unwatched')}
                    className="bg-black/60 border border-white/10 rounded-lg px-2.5 py-1.5 text-gray-200 focus:outline-none focus:border-cyan-500"
                  >
                    <option value="all">All Status</option>
                    <option value="unwatched">Unwatched</option>
                    <option value="watched">Watched</option>
                  </select>

                  {(activeSection === 'recently-watched' || activeSection === 'continue-watching') &&
                    playbackHistory.length > 0 && (
                      <button
                        type="button"
                        onClick={onClearPlayback}
                        className="px-2.5 py-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-400 text-[11px] font-semibold flex items-center gap-1"
                      >
                        <Trash2 className="w-3 h-3" />
                        Clear History
                      </button>
                    )}
                </div>

                {/* Sort, Grid size, View mode */}
                <div className="flex items-center gap-2 text-xs">
                  <select
                    aria-label="Sort videos by"
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as LibrarySortField)}
                    className="bg-black/60 border border-white/10 rounded-lg px-2.5 py-1.5 text-gray-200 focus:outline-none focus:border-cyan-500"
                  >
                    <option value="dateAdded">Date Added</option>
                    <option value="lastPlayed">Recently Played</option>
                    <option value="title">Title</option>
                    <option value="duration">Duration</option>
                    <option value="fileSize">File Size</option>
                    <option value="resolution">Resolution</option>
                    <option value="year">Year</option>
                    <option value="rating">Rating</option>
                  </select>

                  <button
                    type="button"
                    aria-label="Toggle sort direction"
                    onClick={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
                    className="p-1.5 rounded-lg bg-black/60 border border-white/10 text-gray-300 hover:text-cyan-300"
                    title={`Sort ${sortDir === 'asc' ? 'ascending' : 'descending'}`}
                  >
                    <ArrowUpDown className="w-3.5 h-3.5" />
                  </button>

                  {viewMode === 'grid' && (
                    <div className="hidden sm:flex items-center gap-0.5 p-0.5 rounded-lg bg-black/60 border border-white/10">
                      {(['small', 'medium', 'large'] as LibraryGridSize[]).map((sz) => (
                        <button
                          key={sz}
                          type="button"
                          onClick={() => onUpdateSettings({ gridSize: sz })}
                          className={`px-2 py-1 rounded text-[10px] font-bold uppercase transition-colors ${
                            settings.gridSize === sz
                              ? 'bg-cyan-500 text-black'
                              : 'text-gray-400 hover:text-white'
                          }`}
                        >
                          {sz[0]}
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-black/60 border border-white/10">
                    <button
                      type="button"
                      aria-label="Grid view"
                      onClick={() => {
                        setViewMode('grid');
                        onUpdateSettings({ defaultViewMode: 'grid' });
                      }}
                      className={`p-1.5 rounded transition-colors ${
                        viewMode === 'grid'
                          ? 'bg-cyan-500 text-black'
                          : 'text-gray-400 hover:text-white'
                      }`}
                    >
                      <LayoutGrid className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="List view"
                      onClick={() => {
                        setViewMode('list');
                        onUpdateSettings({ defaultViewMode: 'list' });
                      }}
                      className={`p-1.5 rounded transition-colors ${
                        viewMode === 'list'
                          ? 'bg-cyan-500 text-black'
                          : 'text-gray-400 hover:text-white'
                      }`}
                    >
                      <List className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Results Grid / List */}
              {displayedVideos.length === 0 ? (
                <div className="py-16 text-center rounded-2xl bg-[#101114] border border-white/5 space-y-2">
                  <Film className="w-8 h-8 text-gray-600 mx-auto" />
                  <p className="text-sm font-semibold text-gray-300">No matching videos</p>
                  <p className="text-xs text-gray-500">
                    Try clearing your search or adjusting filters.
                  </p>
                </div>
              ) : (
                <>
                  <div
                    className={
                      viewMode === 'grid'
                        ? `grid gap-4 ${GRID_COLUMNS_CLASS[settings.gridSize || 'medium']}`
                        : 'flex flex-col gap-2.5'
                    }
                  >
                    {displayedVideos.slice(0, visibleLimit).map((video) => (
                      <VideoCard
                        key={video.id}
                        video={video}
                        history={historyMap.get(video.id)}
                        viewMode={viewMode}
                        aspectRatio={settings.posterAspectRatio}
                        artworkPreference={settings.defaultArtworkPreference}
                        showWatchedDate={
                          activeSection === 'continue-watching' || activeSection === 'recently-watched'
                        }
                        onPlay={(v, resume) => onPlayVideo(v, resume)}
                        onToggleFavorite={onToggleFavorite}
                        onOpenContextMenu={handleOpenContextMenu}
                        onOpenMore={handleOpenMore}
                      />
                    ))}
                  </div>

                  {displayedVideos.length > visibleLimit && (
                    <div className="flex justify-center pt-4">
                      <button
                        type="button"
                        onClick={() => setVisibleLimit((l) => l + 40)}
                        className="px-5 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white transition-colors"
                      >
                        Load More ({displayedVideos.length - visibleLimit} remaining)
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </main>

      {/* Right-click / More Context Menu */}
      <VideoContextMenu
        video={contextMenu?.video || null}
        position={contextMenu?.position || null}
        history={contextMenu ? historyMap.get(contextMenu.video.id) : undefined}
        manualPlaylists={manualPlaylists}
        onClose={() => setContextMenu(null)}
        onPlay={(video, resume) => onPlayVideo(video, resume)}
        onAddToPlaylist={(playlistId, videoId) => {
          onAddToPlaylist(playlistId, [videoId]);
        }}
        onToggleFavorite={onToggleFavorite}
        onSetWatched={onSetWatched}
        onEditMetadata={onEditMetadata}
        onDeleteVideo={onDeleteVideo}
        onRevealInFolder={onRevealInFolder}
        onRemoveHistory={onDeletePlayback}
      />
    </div>
  );
};
