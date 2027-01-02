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
import {
  PlaybackSaveCoordinator,
  SavePlaybackOptions,
  applyPlaybackToVideos,
  upsertPlaybackHistoryRecord
} from '../utils/playbackTracking';

type LibraryMetadataState = Omit<LibraryDatabaseSnapshot, 'playbackHistory'>;

const EMPTY_METADATA: LibraryMetadataState = {
  schemaVersion: 1,
  videos: [],
  folders: [],
  playlists: getBuiltInSmartPlaylists(),
  playlistVideos: []
};

export function useSmartLibrary(settings: LibrarySettings) {
  // Keep frequently changing playbackHistory separate from library metadata
  const [metadata, setMetadata] = useState<LibraryMetadataState>(EMPTY_METADATA);
  const [playbackHistory, setPlaybackHistory] = useState<PlaybackHistoryRecord[]>([]);
  const [scanProgress, setScanProgress] = useState<LibraryScanProgress | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const videosRef = useRef<LibraryVideoRecord[]>(metadata.videos);
  videosRef.current = metadata.videos;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Per-video save coordinator: deduplicates unchanged writes, serializes concurrent saves,
  // drops stale async responses, and prevents unhandled promise rejections.
  const saveCoordinatorRef = useRef<PlaybackSaveCoordinator | null>(null);
  if (!saveCoordinatorRef.current) {
    saveCoordinatorRef.current = new PlaybackSaveCoordinator({
      persist: (record) => libraryStore.savePlayback(record),
      onCommitted: (saved) => {
        if (!mountedRef.current) return;
        setPlaybackHistory((prev) => upsertPlaybackHistoryRecord(prev, saved));
        setMetadata((prev) => {
          const nextVideos = applyPlaybackToVideos(
            prev.videos,
            saved,
            settingsRef.current.autoMarkWatched
          );
          if (nextVideos === prev.videos) return prev;
          return { ...prev, videos: nextVideos };
        });
      },
      onError: (err) => {
        if (!mountedRef.current) return;
        const message = err instanceof Error ? err.message : 'Failed to save playback progress';
        setError(message);
      }
    });
  }

  const refresh = useCallback(async () => {
    try {
      const next = await libraryStore.getSnapshot();
      if (!mountedRef.current) return;
      saveCoordinatorRef.current?.seed(next.playbackHistory);
      setMetadata({
        schemaVersion: next.schemaVersion,
        videos: next.videos,
        folders: next.folders,
        playlists: next.playlists,
        playlistVideos: next.playlistVideos
      });
      setPlaybackHistory(next.playbackHistory);
      setError(null);
    } catch (err) {
      if (!mountedRef.current) return;
      const message = err instanceof Error ? err.message : 'Failed to load media library';
      setError(message);
    } finally {
      if (mountedRef.current) {
        setIsLoading(false);
      }
    }
  }, []);

  // Initial load & Electron IPC subscriptions
  useEffect(() => {
    void refresh();

    if (!isElectron() || !window.electronAPI) return;

    const unsubProgress = window.electronAPI.onLibraryScanProgress?.((progress) => {
      setScanProgress(progress);
      if (progress.completed || progress.canceled) {
        void refresh();
      }
    });

    const unsubUpdated = window.electronAPI.onLibraryUpdated?.(() => {
      void refresh();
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
      if (updated && mountedRef.current) {
        setMetadata((prev) => ({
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

  // Only enqueue poster jobs when video identity or thumbnail availability changes,
  // never when routine metadata like lastPlayed updates.
  const posterQueueKey = useMemo(
    () =>
      metadata.videos
        .map((v) => `${v.id}:${v.thumbnailPath ? '1' : '0'}:${v.thumbnailError ? 'e' : '0'}`)
        .join('|'),
    [metadata.videos]
  );

  useEffect(() => {
    if (videosRef.current.length > 0) {
      posterQueue.enqueue(videosRef.current);
    }
  }, [posterQueueKey]);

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
    for (const h of playbackHistory) {
      map.set(h.videoId, h);
    }
    return map;
  }, [playbackHistory]);

  // CRUD actions (stable callbacks)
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
      if (updated && mountedRef.current) {
        setMetadata((prev) => {
          const idx = prev.videos.findIndex((v) => v.id === videoId);
          if (idx === -1) return prev;
          const nextVideos = prev.videos.slice();
          nextVideos[idx] = updated;
          return { ...prev, videos: nextVideos };
        });

        if (typeof updates.isWatched === 'boolean') {
          const now = Date.now();
          setPlaybackHistory((prev) => {
            const exists = prev.some((h) => h.videoId === videoId);
            if (!exists && updates.isWatched) {
              const rec: PlaybackHistoryRecord = {
                id: `ph_${videoId}`,
                videoId,
                playbackPosition: updated.duration || 0,
                duration: updated.duration || 0,
                watchedSeconds: updated.duration || 0,
                completionStatus: 'completed',
                lastUpdated: now
              };
              saveCoordinatorRef.current?.seed([...prev, rec]);
              return [...prev, rec];
            }
            const next = prev.map((h) =>
              h.videoId === videoId
                ? {
                    ...h,
                    completionStatus: (updates.isWatched
                      ? 'completed'
                      : h.playbackPosition >= 5
                        ? 'in-progress'
                        : 'unwatched') as PlaybackHistoryRecord['completionStatus'],
                    lastUpdated: now
                  }
                : h
            );
            saveCoordinatorRef.current?.seed(next);
            return next;
          });
        }
      }
      return updated;
    },
    []
  );

  const deleteVideo = useCallback(async (videoId: string) => {
    await libraryStore.deleteVideo(videoId);
    saveCoordinatorRef.current?.forget(videoId);
    if (!mountedRef.current) return;
    setMetadata((prev) => ({
      ...prev,
      videos: prev.videos.filter((v) => v.id !== videoId),
      playlistVideos: prev.playlistVideos.filter((pv) => pv.videoId !== videoId)
    }));
    setPlaybackHistory((prev) => prev.filter((h) => h.videoId !== videoId));
  }, []);

  const toggleFavorite = useCallback(
    async (videoId: string) => {
      const target = videosRef.current.find((v) => v.id === videoId);
      if (!target) return;
      await updateVideo(videoId, { isFavorite: !target.isFavorite });
    },
    [updateVideo]
  );

  const setWatched = useCallback(
    async (videoId: string, watched: boolean) => {
      await updateVideo(videoId, { isWatched: watched });
    },
    [updateVideo]
  );

  const savePlayback = useCallback(
    async (record: PlaybackHistoryRecord, options?: SavePlaybackOptions): Promise<void> => {
      const coordinator = saveCoordinatorRef.current;
      if (!coordinator) return;
      await coordinator.save(record, options);
    },
    []
  );

  const deletePlayback = useCallback(async (videoId: string) => {
    try {
      await libraryStore.deletePlayback(videoId);
      saveCoordinatorRef.current?.forget(videoId);
      if (!mountedRef.current) return;
      setPlaybackHistory((prev) => {
        const next = prev.filter((h) => h.videoId !== videoId);
        return next.length === prev.length ? prev : next;
      });
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : 'Failed to remove playback entry');
      }
    }
  }, []);

  const clearPlayback = useCallback(async () => {
    try {
      await libraryStore.clearPlayback();
      saveCoordinatorRef.current?.clear();
      if (!mountedRef.current) return;
      setPlaybackHistory((prev) => (prev.length === 0 ? prev : []));
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : 'Failed to clear playback history');
      }
    }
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
      if (progress && mountedRef.current) setScanProgress(progress);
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
      if (mountedRef.current) {
        setMetadata((prev) => ({
          ...prev,
          playlists: [...prev.playlists, created]
        }));
      }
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
      if (updated && mountedRef.current) {
        setMetadata((prev) => ({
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
    if (mountedRef.current) {
      setMetadata((prev) => ({
        ...prev,
        playlists: prev.playlists.filter((p) => p.id !== playlistId),
        playlistVideos: prev.playlistVideos.filter((pv) => pv.playlistId !== playlistId)
      }));
    }
  }, []);

  const addToPlaylist = useCallback(
    async (playlistId: string, videoIds: string[]) => {
      const added = await libraryStore.addToPlaylist(playlistId, videoIds);
      if (added.length > 0 && mountedRef.current) {
        setMetadata((prev) => ({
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
    if (mountedRef.current) {
      setMetadata((prev) => ({
        ...prev,
        playlistVideos: prev.playlistVideos.filter(
          (pv) => !(pv.playlistId === playlistId && pv.videoId === videoId)
        )
      }));
    }
  }, []);

  const reorderPlaylist = useCallback(async (playlistId: string, orderedVideoIds: string[]) => {
    await libraryStore.reorderPlaylist(playlistId, orderedVideoIds);
    if (!mountedRef.current) return;
    setMetadata((prev) => {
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

  return useMemo(
    () => ({
      videos: metadata.videos,
      playbackHistory,
      historyMap,
      folders: metadata.folders,
      playlists: metadata.playlists,
      playlistVideos: metadata.playlistVideos,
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
    }),
    [
      metadata,
      playbackHistory,
      historyMap,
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
    ]
  );
}
