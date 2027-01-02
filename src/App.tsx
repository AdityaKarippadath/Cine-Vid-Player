import React, { useState, useCallback, useEffect, useRef } from 'react';
import {
  PlaylistItem,
  PlayerSettings,
  SubtitleSettings,
  SubtitleTrack,
  ToastMessage,
  VideoBookmark
} from './types';
import {
  LibraryNavSection,
  LibrarySettings,
  LibraryVideoRecord
} from './shared/types';
import { SAMPLE_VIDEOS } from './utils/sampleMedia';
import { parseSRT } from './utils/srtParser';
import { parseVTT } from './utils/vttParser';
import { parseASS } from './utils/assParser';
import { extractMkvSubtitles, isMkvContainer } from './utils/mkvSubtitleParser';
import { inspectMkvFile } from './utils/mkvInspector';
import { cleanTitleFromFilename, generateId, isVideoFile, isSubtitleFile } from './utils/fileHelpers';
import { formatTime } from './utils/formatTime';
import { extensionStorage } from './utils/extensionStorage';
import { DEFAULT_LIBRARY_SETTINGS } from './utils/smartPlaylists';
import { useLocalStorage } from './hooks/useLocalStorage';
import { useSmartLibrary } from './hooks/useSmartLibrary';
import {
  libraryStore,
  libraryVideoToPlaylistItem,
  playlistItemToLibraryVideo
} from './services/libraryStore';
import { SmartLibraryView } from './components/Library/SmartLibraryView';
import { MetadataModal } from './components/Library/MetadataModal';
import { VideoPlayer } from './components/VideoPlayer/VideoPlayer';
import { PlaylistPanel } from './components/Playlist/PlaylistPanel';
import { SettingsModal, TabType as SettingsTabType } from './components/Settings/SettingsModal';
import { KeyboardShortcutsModal } from './components/KeyboardShortcuts/KeyboardShortcutsModal';
import { AudioEqualizerModal } from './components/AudioEffects/AudioEqualizerModal';
import { Toast } from './components/Common/Toast';
import { TitleBar } from './components/TitleBar/TitleBar';
import {
  isElectron,
  openNativeVideoFiles,
  openNativeFolder,
  getSingleFileInfo,
  recordWatchHistory
} from './services/electronService';

const DEFAULT_PLAYER_SETTINGS: PlayerSettings = {
  defaultSpeed: 1.0,
  skipSeconds: 10,
  autoPlay: true,
  autoResume: true,
  rememberVolume: true,
  volume: 1.0,
  isMuted: false,
  loop: false,
  audioBoost: true,
  defaultAspectRatio: 'contain',
  themeAccent: '#00F0FF',
  doubleClickAction: 'fullscreen',
  showRemainingTime: false,
  compactControls: false,
  hardwareAcceleration: true,
  playbackCompatibilityMode: 'auto'
};

const DEFAULT_SUBTITLE_SETTINGS: SubtitleSettings = {
  enabled: true,
  size: 'medium',
  color: '#FFFFFF',
  backgroundOpacity: 0.6,
  position: 'bottom',
  font: 'sans',
  bottomOffset: 24,
  syncOffset: 0
};

const INITIAL_BOOKMARKS: VideoBookmark[] = SAMPLE_VIDEOS.flatMap(
  (video) => video.bookmarks || []
);

export default function App() {
  // Persistence for player, subtitle, and smart library settings
  const [playerSettings, setPlayerSettings] = useLocalStorage<PlayerSettings>(
    'cine_player_settings',
    DEFAULT_PLAYER_SETTINGS
  );

  const [subtitleSettings, setSubtitleSettings] = useLocalStorage<SubtitleSettings>(
    'cine_subtitle_settings',
    DEFAULT_SUBTITLE_SETTINGS
  );

  const [librarySettings, setLibrarySettings] = useLocalStorage<LibrarySettings>(
    'cine_library_settings',
    DEFAULT_LIBRARY_SETTINGS
  );

  // Smart Media Library State
  const library = useSmartLibrary(librarySettings);
  const [activeLibrarySection, setActiveLibrarySection] = useState<LibraryNavSection>('home');
  const [editingMetadataVideo, setEditingMetadataVideo] = useState<LibraryVideoRecord | null>(null);

  // Preserve original File objects for dropped local videos (MKV subtitle/diagnostics support)
  const originalFilesRef = useRef<Map<string, File>>(new Map());

  // Playlist & Active Media State
  const [playlist, setPlaylist] = useState<PlaylistItem[]>(SAMPLE_VIDEOS);
  const [isQueueShuffled, setIsQueueShuffled] = useState(false);
  const [currentVideo, setCurrentVideo] = useState<PlaylistItem | null>(null);
  const [startAtZero, setStartAtZero] = useState(false);
  const [currentPlaybackTime, setCurrentPlaybackTime] = useState<number>(0);
  const [currentPlaybackDuration, setCurrentPlaybackDuration] = useState<number>(0);
  const currentPlaybackTimeRef = useRef<number>(0);
  const currentPlaybackDurationRef = useRef<number>(0);
  const lastLegacyHistorySyncRef = useRef<{ videoId: string | null; time: number; wallTime: number; completed: boolean }>({
    videoId: null,
    time: 0,
    wallTime: 0,
    completed: false
  });
  const libraryRef = useRef(library);
  libraryRef.current = library;
  const seekToVideoRef = useRef<((time: number) => void) | null>(null);

  // Bookmarks State & Persistence
  const [bookmarks, setBookmarks] = useLocalStorage<VideoBookmark[]>(
    'cine_video_bookmarks_list',
    INITIAL_BOOKMARKS
  );

  // Modals & Panels State
  const [isPlaylistOpen, setIsPlaylistOpen] = useState(false);
  const [playlistTab, setPlaylistTab] = useState<'playlist' | 'bookmarks'>('playlist');
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTabType | undefined>(undefined);
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false);
  const [isEqualizerOpen, setIsEqualizerOpen] = useState(false);

  // Toast notifications
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const showToast = useCallback((text: string, duration: number = 2200) => {
    const id = generateId();
    setToasts((prev) => [...prev, { id, text, duration }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, duration);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const openSettings = useCallback((tab?: SettingsTabType) => {
    setSettingsInitialTab(tab);
    setIsSettingsOpen(true);
  }, []);

  // Bookmark Management Handlers
  const handleAddBookmark = useCallback(
    (label?: string, color?: string, time?: number) => {
      if (!currentVideo) return;
      const targetTime =
        time !== undefined ? Math.max(0, time) : Math.max(0, currentPlaybackTimeRef.current);
      const formattedTime = formatTime(targetTime, currentPlaybackDurationRef.current >= 3600);
      const newBm: VideoBookmark = {
        id: generateId(),
        videoId: currentVideo.id,
        videoTitle: currentVideo.title,
        timestamp: targetTime,
        label: label || `Bookmark at ${formattedTime}`,
        createdAt: Date.now(),
        color: color || '#00F0FF'
      };

      setBookmarks((prev) => {
        const filtered = prev.filter(
          (b) => !(b.videoId === currentVideo.id && Math.abs(b.timestamp - targetTime) < 0.8)
        );
        const updated = [...filtered, newBm];
        extensionStorage.saveBookmarks(
          currentVideo.id,
          updated.filter((b) => b.videoId === currentVideo.id)
        );
        return updated;
      });
      showToast(`Saved bookmark: "${newBm.label}"`);
    },
    [currentVideo, setBookmarks, showToast]
  );

  const handleUpdateBookmark = useCallback(
    (id: string, newLabel: string, newColor?: string) => {
      setBookmarks((prev) =>
        prev.map((bm) =>
          bm.id === id ? { ...bm, label: newLabel, color: newColor || bm.color } : bm
        )
      );
      showToast('Bookmark updated');
    },
    [setBookmarks, showToast]
  );

  const handleDeleteBookmark = useCallback(
    (id: string) => {
      setBookmarks((prev) => prev.filter((bm) => bm.id !== id));
    },
    [setBookmarks]
  );

  const handleClearBookmarks = useCallback(
    (videoId: string) => {
      setBookmarks((prev) => prev.filter((bm) => bm.videoId !== videoId));
      extensionStorage.saveBookmarks(videoId, []);
    },
    [setBookmarks]
  );

  const handleOpenBookmarksPanel = useCallback(() => {
    setPlaylistTab('bookmarks');
    setIsPlaylistOpen(true);
  }, []);

  const handleOpenPlaylistPanel = useCallback(() => {
    setPlaylistTab('playlist');
    setIsPlaylistOpen(true);
  }, []);

  // Process Local Files (supports videos + subtitles + MKV embedded extraction)
  const handleOpenLocalFiles = useCallback(
    async (files: FileList) => {
      const videoFiles: File[] = [];
      const subFiles: File[] = [];

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        if (isVideoFile(file)) {
          videoFiles.push(file);
        } else if (isSubtitleFile(file)) {
          subFiles.push(file);
        }
      }

      const parsedSubs: SubtitleTrack[] = [];
      for (const subFile of subFiles) {
        try {
          const text = await subFile.text();
          const nameLower = subFile.name.toLowerCase();
          let cues = [];

          if (nameLower.endsWith('.ass') || nameLower.endsWith('.ssa')) {
            cues = parseASS(text);
          } else if (nameLower.endsWith('.srt') || nameLower.endsWith('.sub') || nameLower.endsWith('.sbv')) {
            cues = parseSRT(text);
          } else {
            cues = parseVTT(text);
          }

          if (cues.length > 0) {
            parsedSubs.push({
              id: generateId(),
              label: subFile.name.replace(/\.[^/.]+$/, ''),
              language: 'custom',
              isCustom: true,
              cues
            });
          }
        } catch (e) {
          console.warn('Error reading subtitle file:', e);
        }
      }

      if (videoFiles.length > 0) {
        let totalEmbeddedSubsFound = 0;
        const newItems: PlaylistItem[] = [];

        for (const file of videoFiles) {
          const id = generateId();
          const objectUrl = URL.createObjectURL(file);
          const isMkv = await isMkvContainer(file);
          let embeddedSubs: SubtitleTrack[] = [];
          let mkvResolution: string | undefined;
          let mkvCodec: string | undefined;

          if (isMkv) {
            try {
              embeddedSubs = await extractMkvSubtitles(file);
              totalEmbeddedSubsFound += embeddedSubs.length;
              const diag = await inspectMkvFile(file, file.name);
              if (diag.videoTracks[0]?.width && diag.videoTracks[0]?.height) {
                mkvResolution = `${diag.videoTracks[0].width}x${diag.videoTracks[0].height}`;
              }
              if (diag.primaryVideoCodec) {
                mkvCodec = diag.primaryVideoCodec;
              }
            } catch (e) {
              console.warn('Error extracting MKV embedded subtitles/metadata:', e);
            }
          }

          originalFilesRef.current.set(id, file);
          const combinedSubs = [...embeddedSubs, ...parsedSubs];

          newItems.push({
            id,
            title: cleanTitleFromFilename(file.name),
            url: objectUrl,
            originalFile: file,
            dateAdded: Date.now(),
            metadata: {
              filename: file.name,
              fileSize: file.size,
              resolution: mkvResolution,
              codec: mkvCodec,
              videoType: isMkv ? 'video/x-matroska (MKV Container)' : (file.type || 'video/mp4')
            },
            subtitleTracks: combinedSubs,
            selectedSubtitleTrackId: combinedSubs.length > 0 ? combinedSubs[0].id : null
          });
        }

        // Index into Smart Media Library (poster queue will auto-generate frames)
        await library.upsertVideos(newItems.map(playlistItemToLibraryVideo));

        setPlaylist((prev) => [...newItems, ...prev]);
        setStartAtZero(false);
        setCurrentVideo(newItems[0]);

        if (totalEmbeddedSubsFound > 0) {
          setSubtitleSettings((prev) => ({ ...prev, enabled: true }));
          showToast(
            `Loaded MKV video with ${totalEmbeddedSubsFound} embedded subtitle track${
              totalEmbeddedSubsFound > 1 ? 's' : ''
            }`
          );
        } else {
          showToast(`Added ${newItems.length} video${newItems.length > 1 ? 's' : ''} to library`);
        }
      } else if (parsedSubs.length > 0 && currentVideo) {
        const updatedVideo = {
          ...currentVideo,
          subtitleTracks: [...currentVideo.subtitleTracks, ...parsedSubs],
          selectedSubtitleTrackId: parsedSubs[0].id
        };
        setCurrentVideo(updatedVideo);
        setPlaylist((prev) =>
          prev.map((item) => (item.id === currentVideo.id ? updatedVideo : item))
        );
        setSubtitleSettings((prev) => ({ ...prev, enabled: true }));
        showToast(`Attached subtitle "${parsedSubs[0].label}"`);
      } else {
        showToast('Please select a supported video or subtitle file');
      }
    },
    [currentVideo, library, setSubtitleSettings, showToast]
  );

  // Play a video directly from the Smart Media Library
  const handlePlayLibraryVideo = useCallback(
    (
      video: LibraryVideoRecord,
      resume: boolean = true,
      queue?: LibraryVideoRecord[],
      shuffle: boolean = false
    ) => {
      if (!video.mediaUrl) {
        showToast('Re-open this local file to play it in browser preview');
        return;
      }

      if (queue && queue.length > 0) {
        let items = queue.map((v) =>
          libraryVideoToPlaylistItem(v, originalFilesRef.current, SAMPLE_VIDEOS)
        );
        if (shuffle) {
          const rest = items.filter((i) => i.id !== video.id);
          for (let i = rest.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [rest[i], rest[j]] = [rest[j], rest[i]];
          }
          const head = items.find((i) => i.id === video.id);
          items = head ? [head, ...rest] : rest;
        }
        setIsQueueShuffled(shuffle);
        setPlaylist(items);
        const chosen = items.find((i) => i.id === video.id) || items[0];
        setStartAtZero(!resume);
        setCurrentVideo(chosen);
        return;
      }

      const item = libraryVideoToPlaylistItem(video, originalFilesRef.current, SAMPLE_VIDEOS);
      setPlaylist((prev) => {
        if (prev.some((p) => p.id === item.id)) {
          return prev.map((p) => (p.id === item.id ? item : p));
        }
        return [item, ...prev];
      });
      setIsQueueShuffled(false);
      setStartAtZero(!resume);
      setCurrentVideo(item);
    },
    [showToast]
  );

  // Playlist Navigation
  const handleSelectVideo = useCallback((video: PlaylistItem) => {
    setStartAtZero(false);
    setCurrentVideo(video);
  }, []);

  const handleNextVideo = useCallback(() => {
    if (!currentVideo || playlist.length === 0) return;
    if (isQueueShuffled && playlist.length > 1) {
      const others = playlist.filter((v) => v.id !== currentVideo.id);
      const next = others[Math.floor(Math.random() * others.length)];
      setStartAtZero(false);
      setCurrentVideo(next);
      return;
    }
    const currentIndex = playlist.findIndex((v) => v.id === currentVideo.id);
    if (currentIndex !== -1 && currentIndex < playlist.length - 1) {
      setStartAtZero(false);
      setCurrentVideo(playlist[currentIndex + 1]);
    } else if (playerSettings.loop && playlist.length > 0) {
      setStartAtZero(false);
      setCurrentVideo(playlist[0]);
    }
  }, [currentVideo, playlist, playerSettings.loop, isQueueShuffled]);

  const handlePrevVideo = useCallback(() => {
    if (!currentVideo || playlist.length === 0) return;
    const currentIndex = playlist.findIndex((v) => v.id === currentVideo.id);
    if (currentIndex > 0) {
      setStartAtZero(false);
      setCurrentVideo(playlist[currentIndex - 1]);
    }
  }, [currentVideo, playlist]);

  const handleRemoveFromPlaylist = useCallback((id: string) => {
    setPlaylist((prev) => prev.filter((item) => item.id !== id));
    setCurrentVideo((curr) => (curr?.id === id ? null : curr));
  }, []);

  const handleRenamePlaylistItem = useCallback(
    (id: string, newTitle: string) => {
      setPlaylist((prev) =>
        prev.map((item) => (item.id === id ? { ...item, title: newTitle } : item))
      );
      setCurrentVideo((curr) => (curr?.id === id ? { ...curr, title: newTitle } : curr));
      library.updateVideo(id, { title: newTitle });
    },
    [library]
  );

  const handleReorderPlaylist = useCallback((fromIndex: number, toIndex: number) => {
    setPlaylist((prev) => {
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
  }, []);

  const handleAddSampleVideos = useCallback(async () => {
    await library.seedSamples();
    setPlaylist((prev) => {
      const existingIds = new Set(prev.map((i) => i.id));
      const newSamples = SAMPLE_VIDEOS.filter((s) => !existingIds.has(s.id));
      return [...prev, ...newSamples];
    });
    if (!currentVideo && SAMPLE_VIDEOS.length > 0) {
      setCurrentVideo(SAMPLE_VIDEOS[0]);
    }
    showToast('Loaded open-source sample movies');
  }, [currentVideo, library, showToast]);

  const handleClearPlaylist = useCallback(() => {
    setPlaylist([]);
    setCurrentVideo(null);
    showToast('Active queue cleared');
  }, [showToast]);

  const handleSelectSubtitleTrack = useCallback(
    (trackId: string | null) => {
      if (!currentVideo) return;
      const updated = { ...currentVideo, selectedSubtitleTrackId: trackId };
      setCurrentVideo(updated);
      setPlaylist((prev) =>
        prev.map((item) => (item.id === currentVideo.id ? updated : item))
      );
    },
    [currentVideo]
  );

  const handleAddCustomSubtitleTrack = useCallback(
    (track: SubtitleTrack) => {
      if (!currentVideo) return;
      const updated = {
        ...currentVideo,
        subtitleTracks: [...currentVideo.subtitleTracks, track],
        selectedSubtitleTrackId: track.id
      };
      setCurrentVideo(updated);
      setPlaylist((prev) =>
        prev.map((item) => (item.id === currentVideo.id ? updated : item))
      );
      showToast(`Subtitle loaded: ${track.label}`);
    },
    [currentVideo, showToast]
  );

  const handleSetEmbeddedSubtitleTracks = useCallback(
    (videoId: string, embeddedTracks: SubtitleTrack[]) => {
      setCurrentVideo((prev) => {
        if (!prev || prev.id !== videoId) return prev;
        const externalTracks = prev.subtitleTracks.filter((t) => !t.isEmbedded);
        const merged = [...embeddedTracks, ...externalTracks];
        const hasSelected = merged.some((t) => t.id === prev.selectedSubtitleTrackId);
        const nextSelected = hasSelected
          ? prev.selectedSubtitleTrackId
          : embeddedTracks[0]?.id || prev.selectedSubtitleTrackId || null;
        return {
          ...prev,
          subtitleTracks: merged,
          selectedSubtitleTrackId: nextSelected
        };
      });
      setPlaylist((prev) =>
        prev.map((item) => {
          if (item.id !== videoId) return item;
          const externalTracks = item.subtitleTracks.filter((t) => !t.isEmbedded);
          const merged = [...embeddedTracks, ...externalTracks];
          const hasSelected = merged.some((t) => t.id === item.selectedSubtitleTrackId);
          return {
            ...item,
            subtitleTracks: merged,
            selectedSubtitleTrackId: hasSelected
              ? item.selectedSubtitleTrackId
              : embeddedTracks[0]?.id || item.selectedSubtitleTrackId || null
          };
        })
      );
    },
    []
  );

  const handleAddNativePlaylistItems = useCallback(
    async (items: PlaylistItem[]) => {
      if (!items || items.length === 0) return;
      await library.upsertVideos(items.map(playlistItemToLibraryVideo));
      setPlaylist((prev) => [...items, ...prev]);
      setStartAtZero(false);
      setCurrentVideo(items[0]);
      showToast(`Added ${items.length} file${items.length > 1 ? 's' : ''} to library`);
    },
    [library, showToast]
  );

  const handleReportVideoMetadata = useCallback(
    (videoId: string, meta: { duration: number; width: number; height: number }) => {
      const lib = libraryRef.current;
      const target = lib.videos.find((v) => v.id === videoId);
      if (!target) return;
      const updates: Partial<LibraryVideoRecord> = {};
      if (meta.duration > 0 && Math.abs((target.duration || 0) - meta.duration) > 1) {
        updates.duration = meta.duration;
      }
      if (meta.width > 0 && target.width !== meta.width) updates.width = meta.width;
      if (meta.height > 0 && target.height !== meta.height) updates.height = meta.height;
      if (Object.keys(updates).length > 0) {
        void lib.updateVideo(videoId, updates);
      }
    },
    []
  );

  const handleVideoTimeUpdate = useCallback((t: number, d: number) => {
    currentPlaybackTimeRef.current = t;
    currentPlaybackDurationRef.current = d;
    const roundedTime = Math.floor(t);
    const roundedDuration = Math.floor(d);
    setCurrentPlaybackTime((prev) => (prev === roundedTime ? prev : roundedTime));
    setCurrentPlaybackDuration((prev) => (prev === roundedDuration ? prev : roundedDuration));
  }, []);

  const handleRegisterSeek = useCallback((seekFn: (time: number) => void) => {
    seekToVideoRef.current = seekFn;
  }, []);

  const handleBackToLibrary = useCallback(() => {
    setCurrentVideo(null);
  }, []);

  const handleToggleEqualizer = useCallback(() => {
    setIsEqualizerOpen((prev) => !prev);
  }, []);

  const handleToggleShortcuts = useCallback(() => {
    setIsShortcutsOpen((prev) => !prev);
  }, []);

  const handleToggleSettings = useCallback(() => {
    openSettings();
  }, [openSettings]);

  // Electron native file-open & menu events
  useEffect(() => {
    if (!isElectron() || !window.electronAPI) return;

    const cleanupFileOpened = window.electronAPI.onFileOpened(async (files) => {
      if (!files) return;
      const paths = Array.isArray(files) ? files : [files];
      const newItems: PlaylistItem[] = [];

      for (const p of paths) {
        if (typeof p === 'string' && p.trim()) {
          const item = await getSingleFileInfo(p);
          if (item) newItems.push(item);
        }
      }

      if (newItems.length > 0) {
        await libraryRef.current.upsertVideos(newItems.map(playlistItemToLibraryVideo));
        setPlaylist((prev) => [...newItems, ...prev]);
        setCurrentVideo(newItems[0]);
        showToast(`Opened: ${newItems[0].title}`);
      }
    });

    const cleanupMenu = window.electronAPI.onMenuAction(async (action) => {
      switch (action) {
        case 'open-file': {
          const files = await openNativeVideoFiles();
          if (files.length > 0) handleAddNativePlaylistItems(files);
          break;
        }
        case 'open-folder': {
          const res = await openNativeFolder();
          if (res.folder?.path) {
            await libraryRef.current.addFolder(res.folder.path, res.folder.name);
          } else if (res.items.length > 0) {
            handleAddNativePlaylistItems(res.items);
          }
          break;
        }
        case 'next':
          handleNextVideo();
          break;
        case 'prev':
          handlePrevVideo();
          break;
        case 'open-settings':
          openSettings();
          break;
        case 'open-shortcuts':
          setIsShortcutsOpen(true);
          break;
        case 'open-equalizer':
          setIsEqualizerOpen(true);
          break;
        case 'open-playlist':
          handleOpenPlaylistPanel();
          break;
        case 'open-bookmarks':
          handleOpenBookmarksPanel();
          break;
        case 'about':
          openSettings('desktop');
          break;
        default:
          break;
      }
    });

    return () => {
      cleanupFileOpened();
      cleanupMenu();
    };
  }, [
    handleAddNativePlaylistItems,
    handleNextVideo,
    handlePrevVideo,
    handleOpenPlaylistPanel,
    handleOpenBookmarksPanel,
    openSettings,
    showToast
  ]);

  // Keep legacy watch history sync in Electron store (throttled to ~5s / completion / video switch)
  useEffect(() => {
    if (!currentVideo || currentPlaybackTime <= 0 || !isElectron()) return;
    const isCompleted =
      currentPlaybackDuration > 0 &&
      currentPlaybackTime / currentPlaybackDuration >=
        librarySettings.completionThresholdPercent / 100;
    const last = lastLegacyHistorySyncRef.current;
    const now = Date.now();
    const sameVideo = last.videoId === currentVideo.id;
    const completionChanged = last.completed !== isCompleted;
    const enoughTimeElapsed = now - last.wallTime >= 5000 && Math.abs(currentPlaybackTime - last.time) >= 1;

    if (!sameVideo || completionChanged || enoughTimeElapsed) {
      lastLegacyHistorySyncRef.current = {
        videoId: currentVideo.id,
        time: currentPlaybackTime,
        wallTime: now,
        completed: isCompleted
      };
      recordWatchHistory({
        filePath: currentVideo.originalFile?.name || currentVideo.url,
        title: currentVideo.title,
        position: currentPlaybackTime,
        duration: currentPlaybackDuration,
        completed: isCompleted
      }).catch(() => {});
    }
  }, [currentVideo, currentPlaybackTime, currentPlaybackDuration, librarySettings.completionThresholdPercent]);

  const activeSavedPlayback = currentVideo ? library.historyMap.get(currentVideo.id) : undefined;

  return (
    <div className="w-full h-screen bg-[#050505] text-white flex flex-col font-sans overflow-hidden select-none">
      {/* Native Desktop Title Bar */}
      <TitleBar
        title={currentVideo ? currentVideo.title : 'Smart Media Library'}
        onOpenSettings={() => openSettings()}
        onOpenShortcuts={() => setIsShortcutsOpen(true)}
      />

      {/* Toast Overlay */}
      <Toast toasts={toasts} onDismiss={dismissToast} />

      {/* Main View: Smart Media Library vs Video Player */}
      {!currentVideo ? (
        <SmartLibraryView
          activeSection={activeLibrarySection}
          onSelectSection={setActiveLibrarySection}
          videos={library.videos}
          playbackHistory={library.playbackHistory}
          historyMap={library.historyMap}
          folders={library.folders}
          playlists={library.playlists}
          playlistVideos={library.playlistVideos}
          scanProgress={library.scanProgress}
          isLoading={library.isLoading}
          error={library.error}
          settings={librarySettings}
          onUpdateSettings={(patch) =>
            setLibrarySettings((prev) => ({ ...prev, ...patch }))
          }
          onPlayVideo={handlePlayLibraryVideo}
          onOpenFiles={handleOpenLocalFiles}
          onAddNativeItems={handleAddNativePlaylistItems}
          onAddFolder={async (path, name) => {
            const f = await library.addFolder(path, name);
            showToast(`Added folder "${f.name}"`);
            return f;
          }}
          onScanAll={library.scanAll}
          onCancelScan={library.cancelScan}
          onDismissScanProgress={library.dismissScanProgress}
          onToggleFavorite={(id) => {
            library.toggleFavorite(id);
          }}
          onSetWatched={(id, watched) => {
            library.setWatched(id, watched);
            showToast(watched ? 'Marked as watched' : 'Marked as unwatched');
          }}
          onDeleteVideo={(id) => {
            library.deleteVideo(id);
            showToast('Removed from library');
          }}
          onDeletePlayback={(id) => {
            library.deletePlayback(id);
            showToast('Removed from history');
          }}
          onClearPlayback={() => {
            library.clearPlayback();
            showToast('Playback history cleared');
          }}
          onEditMetadata={(video) => setEditingMetadataVideo(video)}
          onRevealInFolder={(filePath) => {
            libraryStore.revealInFolder(filePath);
          }}
          onCreatePlaylist={async (pl) => {
            const created = await library.createPlaylist(pl);
            showToast(`Created playlist "${created.name}"`);
            return created;
          }}
          onUpdatePlaylist={library.updatePlaylist}
          onDeletePlaylist={async (id) => {
            await library.deletePlaylist(id);
            showToast('Playlist deleted');
          }}
          onAddToPlaylist={async (plId, vidIds) => {
            await library.addToPlaylist(plId, vidIds);
            showToast('Added to playlist');
          }}
          onRemoveFromPlaylist={library.removeFromPlaylist}
          onReorderPlaylist={library.reorderPlaylist}
          onSeedSamples={handleAddSampleVideos}
          onOpenSettings={() => openSettings()}
          onOpenShortcuts={() => setIsShortcutsOpen(true)}
        />
      ) : (
        <VideoPlayer
          currentVideo={currentVideo}
          playlist={playlist}
          settings={playerSettings}
          subtitleSettings={subtitleSettings}
          librarySettings={librarySettings}
          savedPlayback={activeSavedPlayback}
          startAtZero={startAtZero}
          bookmarks={bookmarks}
          onBackToLibrary={handleBackToLibrary}
          onSelectVideo={handleSelectVideo}
          onNextVideo={handleNextVideo}
          onPrevVideo={handlePrevVideo}
          onAddLocalFiles={handleOpenLocalFiles}
          onAddSampleVideos={handleAddSampleVideos}
          onSelectSubtitleTrack={handleSelectSubtitleTrack}
          onAddCustomSubtitleTrack={handleAddCustomSubtitleTrack}
          onSetEmbeddedSubtitleTracks={handleSetEmbeddedSubtitleTracks}
          onUpdateSubtitleSettings={(newSubSettings) =>
            setSubtitleSettings((prev) => ({ ...prev, ...newSubSettings }))
          }
          onUpdatePlayerSettings={(newPlayerSettings) =>
            setPlayerSettings((prev) => ({ ...prev, ...newPlayerSettings }))
          }
          onTogglePlaylist={handleOpenPlaylistPanel}
          onToggleBookmarks={handleOpenBookmarksPanel}
          onAddBookmark={handleAddBookmark}
          onSelectBookmark={(bm) => {
            if (currentVideo && bm.videoId !== currentVideo.id) {
              const target = playlist.find((v) => v.id === bm.videoId);
              if (target) setCurrentVideo(target);
            }
            if (seekToVideoRef.current) {
              seekToVideoRef.current(bm.timestamp);
            }
          }}
          onToggleSettings={handleToggleSettings}
          onToggleEqualizer={handleToggleEqualizer}
          onToggleShortcuts={handleToggleShortcuts}
          onShowToast={showToast}
          onTimeUpdate={handleVideoTimeUpdate}
          onSavePlaybackProgress={library.savePlayback}
          onReportVideoMetadata={handleReportVideoMetadata}
          onRegisterSeek={handleRegisterSeek}
        />
      )}

      {/* Slide-in Playlist & Bookmarks Panel */}
      <PlaylistPanel
        isOpen={isPlaylistOpen}
        onClose={() => setIsPlaylistOpen(false)}
        playlist={playlist}
        currentVideoId={currentVideo?.id}
        currentTime={currentPlaybackTime}
        duration={currentPlaybackDuration}
        bookmarks={bookmarks}
        initialTab={playlistTab}
        onSeek={(time) => {
          if (seekToVideoRef.current) seekToVideoRef.current(time);
        }}
        onSelectVideo={(video) => {
          handleSelectVideo(video);
          setIsPlaylistOpen(false);
        }}
        onRemoveVideo={handleRemoveFromPlaylist}
        onRenameVideo={handleRenamePlaylistItem}
        onReorderPlaylist={handleReorderPlaylist}
        onAddLocalFiles={handleOpenLocalFiles}
        onAddPlaylistItems={handleAddNativePlaylistItems}
        onAddSampleVideos={handleAddSampleVideos}
        onClearPlaylist={handleClearPlaylist}
        onAddBookmark={handleAddBookmark}
        onUpdateBookmark={handleUpdateBookmark}
        onDeleteBookmark={handleDeleteBookmark}
        onClearBookmarks={handleClearBookmarks}
        onShowToast={showToast}
      />

      {/* Metadata Editor & Optional TMDB Enrichment Modal */}
      <MetadataModal
        isOpen={Boolean(editingMetadataVideo)}
        video={editingMetadataVideo}
        librarySettings={librarySettings}
        onClose={() => setEditingMetadataVideo(null)}
        onSave={async (videoId, updates) => {
          await library.updateVideo(videoId, updates);
          showToast('Metadata saved');
        }}
        onOpenMetadataSettings={() => {
          setEditingMetadataVideo(null);
          openSettings('metadata');
        }}
      />

      {/* Settings Modal */}
      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        playerSettings={playerSettings}
        subtitleSettings={subtitleSettings}
        librarySettings={librarySettings}
        folders={library.folders}
        initialTab={settingsInitialTab}
        onUpdatePlayerSettings={(newSettings) =>
          setPlayerSettings((prev) => ({ ...prev, ...newSettings }))
        }
        onUpdateSubtitleSettings={(newSettings) =>
          setSubtitleSettings((prev) => ({ ...prev, ...newSettings }))
        }
        onUpdateLibrarySettings={(newSettings) =>
          setLibrarySettings((prev) => ({ ...prev, ...newSettings }))
        }
        onAddFolder={async (folderPath, name) => {
          const f = await library.addFolder(folderPath, name);
          showToast(`Added folder "${f.name}"`);
        }}
        onRemoveFolder={async (folderId) => {
          await library.removeFolder(folderId);
          showToast('Folder removed');
        }}
        onScanAll={library.scanAll}
        onResetDefaults={() => {
          setPlayerSettings(DEFAULT_PLAYER_SETTINGS);
          setSubtitleSettings(DEFAULT_SUBTITLE_SETTINGS);
          setLibrarySettings(DEFAULT_LIBRARY_SETTINGS);
          showToast('Settings reset to defaults');
        }}
      />

      {/* Keyboard Shortcuts Reference Modal */}
      <KeyboardShortcutsModal
        isOpen={isShortcutsOpen}
        onClose={() => setIsShortcutsOpen(false)}
        skipSeconds={playerSettings.skipSeconds}
      />

      {/* Audio Equalizer & Boost Modal */}
      <AudioEqualizerModal
        isOpen={isEqualizerOpen}
        onClose={() => setIsEqualizerOpen(false)}
        audioBoostEnabled={playerSettings.audioBoost}
        onToggleAudioBoost={(enabled) => {
          setPlayerSettings((prev) => ({ ...prev, audioBoost: enabled }));
          showToast(enabled ? 'Cine Media Volume Boost ON (200%)' : 'Volume Boost OFF');
        }}
      />
    </div>
  );
}
