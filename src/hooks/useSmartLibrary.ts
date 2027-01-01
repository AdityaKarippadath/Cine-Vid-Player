import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  LibraryDatabaseSnapshot,
  LibraryFolder,
  LibraryPlaylistRecord,
  LibraryScanProgress,
  LibrarySettings,
  LibraryVideoRecord,
  PlaybackHistoryRecord,
  PlaylistVideoJoinRecord
} from '../shared/types';
import { libraryStore } from '../services/libraryStore';
import { posterQueue, PosterExtractionResult } from '../services/posterGenerator';
import { isElectron } from '../services/electronService';
import { getBuiltInSmartPlaylists } from '../utils/smartPlaylists';

const EMPTY_SNAPSHOT: LibraryDatabaseSnapshot = {
  schemaVersion: 1,
  videos: [],
  playbackHistory: [],
  folders: [],
  playlists: getBuiltInSmartPlaylists(),
  playlistVideos: []
};

export function useSmartLibrary(settings: LibrarySettings) {
  const [snapshot, setSnapshot] = useState<LibraryDatabaseSnapshot>(EMPTY_SNAPSHOT);
  const [scanProgress, setScanProgress] = useState<LibraryScanProgress | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const refresh = useCallback(async () => {
    try {
      const next = await libraryStore.getSnapshot();
      setSnapshot(next);
      setError(null);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load media library';
      setError(message);
    } finally {
      setIsLoading(false);
    }
  }, []);

  // Initial load & Electron IPC subscriptions
  useEffect(() => {
    refresh();

    if (!isElectron() || !window.electronAPI) return;

    const unsubProgress = window.electronAPI.onLibraryScanProgress?.((progress) => {
      setScanProgress(progress);
      if (progress.completed || progress.canceled) {
        refresh();
      }
    });

    const unsubUpdated = window.electronAPI.onLibraryUpdated?.(() => {
      refresh();
    });

    return () => {
      unsubProgress?.();
      unsubUpdated?.();
    };
  }, [refresh]);

  // Configure & run background poster generation queue
  const handlePosterExtracted = useCallback(async (result: PosterExtractionResult) => {
    const updates: Partial<LibraryVideoRecord> = {};
    if (result.duration > 0) updates.duration = result.duration;
    if (result.width > 0) updates.width = result.width;
    if (result.height > 0) updates.height = result.height;

    if (result.thumbnailDataUrl) {
      try {
        const savedPath = await libraryStore.saveThumbnail(result.videoId, result.thumbnailDataUrl);
        updates.thumbnailPath = savedPath;
        updates.thumbnailError = false;
      } catch {
        updates.thumbnailError = true;
      }
    } else if (result.error) {
      updates.thumbnailError = true;
    }

    if (Object.keys(updates).length > 0) {
      const updated = await libraryStore.updateVideo(result.videoId, updates);
      if (updated) {
        setSnapshot((prev) => ({
          ...prev,
          videos: prev.videos.map((v) => (v.id === updated.id ? updated : v))
        }));
      }
    }
  }, []);

  useEffect(() => {
    posterQueue.configure({
      maxConcurrent: settings.maxConcurrentThumbnailJobs || 2,
      quality: settings.thumbnailQuality || 'medium',
      onComplete: handlePosterExtracted
    });
  }, [settings.maxConcurrentThumbnailJobs, settings.thumbnailQuality, handlePosterExtracted]);

  useEffect(() => {
    if (snapshot.videos.length > 0) {
      posterQueue.enqueue(snapshot.videos);
    }
  }, [snapshot.videos]);

  // Periodic auto-scan in Electron desktop mode
  useEffect(() => {
    if (!isElectron() || !settings.autoScan) return;
    const minutes = Math.max(5, Math.min(240, settings.scanIntervalMinutes || 30));
    const interval = setInterval(() => {
      libraryStore.scanAll().catch(() => {});
    }, minutes * 60_000);
    return () => clearInterval(interval);
  }, [settings.autoScan, settings.scanIntervalMinutes]);

  // Secondary fast lookup map for playback history
  const historyMap = useMemo(() => {
    const map = new Map<string, PlaybackHistoryRecord>();
    for (const h of snapshot.playbackHistory) {
      map.set(h.videoId, h);
    }
    return map;
  }, [snapshot.playbackHistory]);

  // CRUD actions
  const upsertVideos = useCallback(
    async (videos: LibraryVideoRecord[]) => {
      if (videos.length === 0) return;
      await libraryStore.upsertVideos(videos);
      await refresh();
    },
    [refresh]
  );

  const updateVideo = useCallback(
    async (videoId: string, updates: Partial<LibraryVideoRecord>) => {
      const updated = await libraryStore.updateVideo(videoId, updates);
      if (updated) {
        setSnapshot((prev) => ({
          ...prev,
          videos: prev.videos.map((v) => (v.id === videoId ? updated : v)),
          playbackHistory:
            typeof updates.isWatched === 'boolean'
              ? (() => {
                  const exists = prev.playbackHistory.some((h) => h.videoId === videoId);
                  if (!exists && updates.isWatched) {
                    return [
                      ...prev.playbackHistory,
                      {
                        id: `ph_${videoId}`,
                        videoId,
                        playbackPosition: updated.duration || 0,
                        duration: updated.duration || 0,
                        watchedSeconds: updated.duration || 0,
                        completionStatus: 'completed',
                        lastUpdated: Date.now()
                      }
                    ];
                  }
                  return prev.playbackHistory.map((h) =>
                    h.videoId === videoId
                      ? {
                          ...h,
                          completionStatus: updates.isWatched
                            ? 'completed'
                            : h.playbackPosition >= 5
                              ? 'in-progress'
                              : 'unwatched',
                          lastUpdated: Date.now()
                        }
                      : h
                  );
                })()
              : prev.playbackHistory
        }));
      }
      return updated;
    },
    []
  );

  const deleteVideo = useCallback(async (videoId: string) => {
    await libraryStore.deleteVideo(videoId);
    setSnapshot((prev) => ({
      ...prev,
      videos: prev.videos.filter((v) => v.id !== videoId),
      playbackHistory: prev.playbackHistory.filter((h) => h.videoId !== videoId),
      playlistVideos: prev.playlistVideos.filter((pv) => pv.videoId !== videoId)
    }));
  }, []);

  const toggleFavorite = useCallback(
    async (videoId: string) => {
      const target = snapshot.videos.find((v) => v.id === videoId);
      if (!target) return;
      await updateVideo(videoId, { isFavorite: !target.isFavorite });
    },
    [snapshot.videos, updateVideo]
  );

  const setWatched = useCallback(
    async (videoId: string, watched: boolean) => {
      await updateVideo(videoId, { isWatched: watched });
    },
    [updateVideo]
  );

  const savePlayback = useCallback(async (record: PlaybackHistoryRecord) => {
    const saved = await libraryStore.savePlayback(record);
    if (!saved) return;
    setSnapshot((prev) => {
      const exists = prev.playbackHistory.some((h) => h.videoId === saved.videoId);
      const nextHistory = exists
        ? prev.playbackHistory.map((h) => (h.videoId === saved.videoId ? saved : h))
        : [...prev.playbackHistory, saved];
      const nextVideos = prev.videos.map((v) =>
        v.id === saved.videoId
          ? {
              ...v,
              lastPlayed: saved.lastUpdated,
              duration: saved.duration > 0 ? saved.duration : v.duration,
              isWatched:
                saved.completionStatus === 'completed' && settingsRef.current.autoMarkWatched
                  ? true
                  : v.isWatched
            }
          : v
      );
      return {
        ...prev,
        playbackHistory: nextHistory,
        videos: nextVideos
      };
    });
  }, []);

  const deletePlayback = useCallback(async (videoId: string) => {
    await libraryStore.deletePlayback(videoId);
    setSnapshot((prev) => ({
      ...prev,
      playbackHistory: prev.playbackHistory.filter((h) => h.videoId !== videoId)
    }));
  }, []);

  const clearPlayback = useCallback(async () => {
    await libraryStore.clearPlayback();
    setSnapshot((prev) => ({
      ...prev,
      playbackHistory: []
    }));
  }, []);

  const addFolder = useCallback(
    async (folderPath: string, name?: string): Promise<LibraryFolder> => {
      const folder = await libraryStore.addFolder(folderPath, name);
      await refresh();
      return folder;
    },
    [refresh]
  );

  const removeFolder = useCallback(
    async (folderId: string) => {
      await libraryStore.removeFolder(folderId);
      await refresh();
    },
    [refresh]
  );

  const scanFolder = useCallback(
    async (folderId: string) => {
      const progress = await libraryStore.scanFolder(folderId);
      if (progress) setScanProgress(progress);
      await refresh();
    },
    [refresh]
  );

  const scanAll = useCallback(async () => {
    await libraryStore.scanAll();
    await refresh();
  }, [refresh]);

  const cancelScan = useCallback(async () => {
    await libraryStore.cancelScan();
  }, []);

  const dismissScanProgress = useCallback(() => {
    setScanProgress(null);
  }, []);

  const createPlaylist = useCallback(
    async (playlist: Omit<LibraryPlaylistRecord, 'id' | 'dateCreated' | 'dateUpdated'>) => {
      const created = await libraryStore.createPlaylist(playlist);
      setSnapshot((prev) => ({
        ...prev,
        playlists: [...prev.playlists, created]
      }));
      return created;
    },
    []
  );

  const updatePlaylist = useCallback(
    async (
      playlistId: string,
      updates: Partial<Pick<LibraryPlaylistRecord, 'name' | 'description' | 'rulesJson'>>
    ) => {
      const updated = await libraryStore.updatePlaylist(playlistId, updates);
      if (updated) {
        setSnapshot((prev) => ({
          ...prev,
          playlists: prev.playlists.map((p) => (p.id === playlistId ? updated : p))
        }));
      }
      return updated;
    },
    []
  );

  const deletePlaylist = useCallback(async (playlistId: string) => {
    await libraryStore.deletePlaylist(playlistId);
    setSnapshot((prev) => ({
      ...prev,
      playlists: prev.playlists.filter((p) => p.id !== playlistId),
      playlistVideos: prev.playlistVideos.filter((pv) => pv.playlistId !== playlistId)
    }));
  }, []);

  const addToPlaylist = useCallback(
    async (playlistId: string, videoIds: string[]) => {
      const added = await libraryStore.addToPlaylist(playlistId, videoIds);
      if (added.length > 0) {
        setSnapshot((prev) => ({
          ...prev,
          playlistVideos: [...prev.playlistVideos, ...added]
        }));
      }
      return added;
    },
    []
  );

  const removeFromPlaylist = useCallback(async (playlistId: string, videoId: string) => {
    await libraryStore.removeFromPlaylist(playlistId, videoId);
    setSnapshot((prev) => ({
      ...prev,
      playlistVideos: prev.playlistVideos.filter(
        (pv) => !(pv.playlistId === playlistId && pv.videoId === videoId)
      )
    }));
  }, []);

  const reorderPlaylist = useCallback(async (playlistId: string, orderedVideoIds: string[]) => {
    await libraryStore.reorderPlaylist(playlistId, orderedVideoIds);
    setSnapshot((prev) => {
      const others = prev.playlistVideos.filter((pv) => pv.playlistId !== playlistId);
      const map = new Map<string, PlaylistVideoJoinRecord>(
        prev.playlistVideos
          .filter((pv) => pv.playlistId === playlistId)
          .map((pv) => [pv.videoId, pv] as const)
      );
      const next: PlaylistVideoJoinRecord[] = orderedVideoIds
        .map((vidId, idx) => {
          const item = map.get(vidId);
          return item ? { ...item, sortOrder: idx } : null;
        })
        .filter((x): x is PlaylistVideoJoinRecord => x !== null);
      return {
        ...prev,
        playlistVideos: [...others, ...next]
      };
    });
  }, []);

  const seedSamples = useCallback(async () => {
    await libraryStore.seedSampleMovies();
    await refresh();
  }, [refresh]);

  return {
    videos: snapshot.videos,
    playbackHistory: snapshot.playbackHistory,
    historyMap,
    folders: snapshot.folders,
    playlists: snapshot.playlists,
    playlistVideos: snapshot.playlistVideos,
    scanProgress,
    isLoading,
    error,
    refresh,
    upsertVideos,
    updateVideo,
    deleteVideo,
    toggleFavorite,
    setWatched,
    savePlayback,
    deletePlayback,
    clearPlayback,
    addFolder,
    removeFolder,
    scanFolder,
    scanAll,
    cancelScan,
    dismissScanProgress,
    createPlaylist,
    updatePlaylist,
    deletePlaylist,
    addToPlaylist,
    removeFromPlaylist,
    reorderPlaylist,
    seedSamples
  };
}
