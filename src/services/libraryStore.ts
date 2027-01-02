import {
  LibraryDatabaseSnapshot,
  LibraryFolder,
  LibraryPlaylistRecord,
  LibraryScanProgress,
  LibraryVideoRecord,
  PlaybackHistoryRecord,
  PlaylistVideoJoinRecord
} from '../shared/types';
import { PlaylistItem } from '../types';
import { SAMPLE_VIDEOS } from '../utils/sampleMedia';
import {
  extractTitleAndYear,
  getBuiltInSmartPlaylists,
  getPreferredArtwork,
  mergeVideoRecords,
  normalizeFormatLabel,
  parseResolutionString
} from '../utils/smartPlaylists';
import { isElectron } from './electronService';
import {
  computeVideoPlaybackPatch,
  hasMeaningfulPlaybackChange,
  normalizePlaybackRecord
} from '../utils/playbackTracking';

const WEB_DB_KEY = 'cine_smart_library_db_v1';
const WEB_SEEDED_KEY = 'cine_smart_library_seeded_v1';
const SCHEMA_VERSION = 1;

function createEmptySnapshot(): LibraryDatabaseSnapshot {
  return {
    schemaVersion: SCHEMA_VERSION,
    videos: [],
    playbackHistory: [],
    folders: [],
    playlists: getBuiltInSmartPlaylists(),
    playlistVideos: []
  };
}

/**
 * Converts existing PlaylistItem (sample or dropped local file) into a normalized LibraryVideoRecord.
 */
export function playlistItemToLibraryVideo(item: PlaylistItem): LibraryVideoRecord {
  const filename = item.metadata?.filename || `${item.title}.mp4`;
  const parsedRes = parseResolutionString(item.metadata?.resolution);
  const { title, year } = extractTitleAndYear(filename);
  const isBlob = item.url.startsWith('blob:');
  const filePath = item.originalFile
    ? `local://${item.originalFile.name}:${item.originalFile.size}:${item.originalFile.lastModified}`
    : item.url;

  return {
    id: item.id,
    filePath,
    mediaUrl: item.url,
    fileName: filename,
    title: item.title || title,
    year,
    containerFormat: normalizeFormatLabel(item.metadata?.videoType, filename),
    duration: item.duration || item.metadata?.duration || 0,
    width: parsedRes.width,
    height: parsedRes.height,
    frameRate: item.metadata?.framerate,
    videoCodec: item.metadata?.codec,
    fileSize: item.metadata?.fileSize || item.originalFile?.size || 0,
    thumbnailPath: item.isSample && !isBlob ? item.posterUrl || null : null,
    posterPath: item.posterUrl || null,
    backdropPath: item.posterUrl || null,
    artworkPreference: item.posterUrl ? 'external' : 'generated',
    dateAdded: item.dateAdded || Date.now(),
    lastPlayed: null,
    isFavorite: false,
    isWatched: false,
    isSample: Boolean(item.isSample),
    metadataSource: item.isSample ? 'manual' : 'local'
  };
}

/**
 * Converts a LibraryVideoRecord back into a PlaylistItem compatible with the existing VideoPlayer.
 */
export function libraryVideoToPlaylistItem(
  video: LibraryVideoRecord,
  existingOriginalFiles?: Map<string, File>,
  existingSamples?: PlaylistItem[]
): PlaylistItem {
  const sampleMatch = existingSamples?.find((s) => s.id === video.id || s.url === video.mediaUrl);
  const originalFile = existingOriginalFiles?.get(video.id);

  const isLocalPath =
    Boolean(video.filePath) &&
    !/^(https?:|blob:|data:|media:)/i.test(video.filePath);

  return {
    id: video.id,
    title: video.title,
    url: video.mediaUrl,
    filePath: isLocalPath ? video.filePath : undefined,
    originalFile,
    duration: video.duration || sampleMatch?.duration,
    dateAdded: video.dateAdded,
    posterUrl: getPreferredArtwork(video) || sampleMatch?.posterUrl || undefined,
    isSample: video.isSample,
    metadata: {
      filename: video.fileName,
      resolution: video.width && video.height ? `${video.width} × ${video.height}` : sampleMatch?.metadata?.resolution,
      duration: video.duration,
      fileSize: video.fileSize,
      videoType: sampleMatch?.metadata?.videoType || `video/${video.containerFormat.toLowerCase()}`,
      framerate: video.frameRate,
      codec: video.videoCodec
    },
    subtitleTracks: sampleMatch?.subtitleTracks || [],
    selectedSubtitleTrackId: sampleMatch?.selectedSubtitleTrackId || null
  };
}

function buildSeededSampleRecords(): LibraryVideoRecord[] {
  return SAMPLE_VIDEOS.map((s) => ({
    ...playlistItemToLibraryVideo(s),
    metadataSource: 'local'
  }));
}

function loadWebDb(): LibraryDatabaseSnapshot {
  if (typeof window === 'undefined' || !window.localStorage) {
    return createEmptySnapshot();
  }
  try {
    const raw = window.localStorage.getItem(WEB_DB_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LibraryDatabaseSnapshot>;
      const builtIns = getBuiltInSmartPlaylists();
      const customPlaylists = (Array.isArray(parsed.playlists) ? parsed.playlists : []).filter(
        (p) => p.playlistType !== 'smart-builtin'
      );
      return {
        schemaVersion: SCHEMA_VERSION,
        videos: Array.isArray(parsed.videos) ? parsed.videos : [],
        playbackHistory: Array.isArray(parsed.playbackHistory) ? parsed.playbackHistory : [],
        folders: Array.isArray(parsed.folders) ? parsed.folders : [],
        playlists: [...builtIns, ...customPlaylists],
        playlistVideos: Array.isArray(parsed.playlistVideos) ? parsed.playlistVideos : []
      };
    }

    // First run in web preview: seed open-source sample catalog for rich initial experience
    const alreadySeeded = window.localStorage.getItem(WEB_SEEDED_KEY);
    const snapshot = createEmptySnapshot();
    if (!alreadySeeded) {
      snapshot.videos = buildSeededSampleRecords();
      window.localStorage.setItem(WEB_SEEDED_KEY, '1');
      saveWebDb(snapshot);
    }
    return snapshot;
  } catch {
    return createEmptySnapshot();
  }
}

function saveWebDb(snapshot: LibraryDatabaseSnapshot): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    // Strip ephemeral blob: thumbnail URLs so stale object URLs aren't persisted across reloads
    const sanitizable: LibraryDatabaseSnapshot = {
      ...snapshot,
      playlists: snapshot.playlists.filter((p) => p.playlistType !== 'smart-builtin'),
      videos: snapshot.videos.map((v) => ({
        ...v,
        mediaUrl: v.mediaUrl.startsWith('blob:') ? '' : v.mediaUrl,
        thumbnailPath: v.thumbnailPath?.startsWith('blob:') ? null : v.thumbnailPath
      }))
    };
    window.localStorage.setItem(WEB_DB_KEY, JSON.stringify(sanitizable));
  } catch {
    // Ignore storage quota errors (e.g., very large thumbnail data URLs)
  }
}

export const libraryStore = {
  async getSnapshot(): Promise<LibraryDatabaseSnapshot> {
    if (isElectron() && window.electronAPI?.getLibrarySnapshot) {
      const snap = await window.electronAPI.getLibrarySnapshot();
      // If completely empty on first launch, seed sample open-source movies once
      if (snap.videos.length === 0 && snap.folders.length === 0) {
        const seeded = await window.electronAPI.getStoreValue<boolean>('librarySampleSeeded', false);
        if (!seeded) {
          await window.electronAPI.setStoreValue('librarySampleSeeded', true);
          const seedRecords = buildSeededSampleRecords();
          await window.electronAPI.upsertLibraryVideos(seedRecords);
          return window.electronAPI.getLibrarySnapshot();
        }
      }
      return snap;
    }
    return loadWebDb();
  },

  async upsertVideos(videos: LibraryVideoRecord[]): Promise<LibraryVideoRecord[]> {
    if (isElectron() && window.electronAPI?.upsertLibraryVideos) {
      return window.electronAPI.upsertLibraryVideos(videos);
    }
    const db = loadWebDb();
    db.videos = mergeVideoRecords(db.videos, videos);
    saveWebDb(db);
    return videos;
  },

  async updateVideo(
    videoId: string,
    updates: Partial<LibraryVideoRecord>
  ): Promise<LibraryVideoRecord | null> {
    if (isElectron() && window.electronAPI?.updateLibraryVideo) {
      return window.electronAPI.updateLibraryVideo(videoId, updates);
    }
    const db = loadWebDb();
    const idx = db.videos.findIndex((v) => v.id === videoId);
    if (idx === -1) return null;
    const updated: LibraryVideoRecord = { ...db.videos[idx], ...updates, id: videoId };
    db.videos[idx] = updated;

    if (typeof updates.isWatched === 'boolean') {
      const hIdx = db.playbackHistory.findIndex((h) => h.videoId === videoId);
      if (hIdx !== -1) {
        db.playbackHistory[hIdx] = {
          ...db.playbackHistory[hIdx],
          completionStatus: updates.isWatched
            ? 'completed'
            : db.playbackHistory[hIdx].playbackPosition >= 5
              ? 'in-progress'
              : 'unwatched',
          lastUpdated: Date.now()
        };
      } else if (updates.isWatched) {
        db.playbackHistory.push({
          id: `ph_${videoId}`,
          videoId,
          playbackPosition: updated.duration || 0,
          duration: updated.duration || 0,
          watchedSeconds: updated.duration || 0,
          completionStatus: 'completed',
          lastUpdated: Date.now()
        });
      }
    }

    saveWebDb(db);
    return updated;
  },

  async deleteVideo(videoId: string): Promise<boolean> {
    if (isElectron() && window.electronAPI?.deleteLibraryVideo) {
      return window.electronAPI.deleteLibraryVideo(videoId);
    }
    const db = loadWebDb();
    db.videos = db.videos.filter((v) => v.id !== videoId);
    db.playbackHistory = db.playbackHistory.filter((h) => h.videoId !== videoId);
    db.playlistVideos = db.playlistVideos.filter((pv) => pv.videoId !== videoId);
    saveWebDb(db);
    return true;
  },

  async savePlayback(record: PlaybackHistoryRecord): Promise<PlaybackHistoryRecord | null> {
    const normalized = normalizePlaybackRecord(record);
    if (isElectron() && window.electronAPI?.saveLibraryPlayback) {
      return window.electronAPI.saveLibraryPlayback(normalized);
    }
    const db = loadWebDb();
    const hIdx = db.playbackHistory.findIndex((h) => h.videoId === normalized.videoId);
    const existing = hIdx !== -1 ? db.playbackHistory[hIdx] : undefined;

    if (!hasMeaningfulPlaybackChange(existing, normalized, { positionThresholdSec: 0.5 })) {
      return null;
    }

    if (hIdx !== -1) {
      db.playbackHistory[hIdx] = normalized;
    } else {
      db.playbackHistory.push(normalized);
    }

    const vIdx = db.videos.findIndex((v) => v.id === normalized.videoId);
    if (vIdx !== -1) {
      const patch = computeVideoPlaybackPatch(db.videos[vIdx], normalized, true);
      if (patch) {
        db.videos[vIdx] = { ...db.videos[vIdx], ...patch };
      }
    }
    saveWebDb(db);
    return normalized;
  },

  async deletePlayback(videoId: string): Promise<void> {
    if (isElectron() && window.electronAPI?.deleteLibraryPlayback) {
      await window.electronAPI.deleteLibraryPlayback(videoId);
      return;
    }
    const db = loadWebDb();
    db.playbackHistory = db.playbackHistory.filter((h) => h.videoId !== videoId);
    saveWebDb(db);
  },

  async clearPlayback(): Promise<void> {
    if (isElectron() && window.electronAPI?.clearLibraryPlayback) {
      await window.electronAPI.clearLibraryPlayback();
      return;
    }
    const db = loadWebDb();
    db.playbackHistory = [];
    saveWebDb(db);
  },

  async addFolder(folderPath: string, name?: string): Promise<LibraryFolder> {
    if (isElectron() && window.electronAPI?.addLibraryFolderAndScan) {
      return window.electronAPI.addLibraryFolderAndScan(folderPath, name);
    }
    const db = loadWebDb();
    const folder: LibraryFolder = {
      id: `lib_${Date.now()}`,
      path: folderPath,
      name: name || folderPath,
      addedAt: Date.now(),
      fileCount: 0,
      lastScanned: Date.now()
    };
    db.folders.push(folder);
    saveWebDb(db);
    return folder;
  },

  async removeFolder(folderId: string): Promise<void> {
    if (isElectron() && window.electronAPI?.removeLibraryFolderAndUnwatch) {
      await window.electronAPI.removeLibraryFolderAndUnwatch(folderId);
      return;
    }
    const db = loadWebDb();
    db.folders = db.folders.filter((f) => f.id !== folderId);
    saveWebDb(db);
  },

  async scanFolder(folderId: string): Promise<LibraryScanProgress | null> {
    if (isElectron() && window.electronAPI?.scanLibraryFolderById) {
      return window.electronAPI.scanLibraryFolderById(folderId);
    }
    return null;
  },

  async scanAll(): Promise<void> {
    if (isElectron() && window.electronAPI?.scanAllLibraryFolders) {
      await window.electronAPI.scanAllLibraryFolders();
    }
  },

  async cancelScan(): Promise<void> {
    if (isElectron() && window.electronAPI?.cancelLibraryScan) {
      await window.electronAPI.cancelLibraryScan();
    }
  },

  async saveThumbnail(videoId: string, dataUrl: string): Promise<string> {
    if (isElectron() && window.electronAPI?.saveLibraryThumbnail) {
      const savedUrl = await window.electronAPI.saveLibraryThumbnail(videoId, dataUrl);
      if (savedUrl) return savedUrl;
    }
    // Web preview stores compact thumbnail directly in memory/localStorage
    await libraryStore.updateVideo(videoId, { thumbnailPath: dataUrl, thumbnailError: false });
    return dataUrl;
  },

  async createPlaylist(
    playlist: Omit<LibraryPlaylistRecord, 'id' | 'dateCreated' | 'dateUpdated'>
  ): Promise<LibraryPlaylistRecord> {
    if (isElectron() && window.electronAPI?.createLibraryPlaylist) {
      return window.electronAPI.createLibraryPlaylist(playlist);
    }
    const db = loadWebDb();
    const now = Date.now();
    const created: LibraryPlaylistRecord = {
      ...playlist,
      id: `pl_${now}_${Math.random().toString(36).slice(2, 6)}`,
      dateCreated: now,
      dateUpdated: now
    };
    db.playlists.push(created);
    saveWebDb(db);
    return created;
  },

  async updatePlaylist(
    playlistId: string,
    updates: Partial<Pick<LibraryPlaylistRecord, 'name' | 'description' | 'rulesJson'>>
  ): Promise<LibraryPlaylistRecord | null> {
    if (isElectron() && window.electronAPI?.updateLibraryPlaylist) {
      return window.electronAPI.updateLibraryPlaylist(playlistId, updates);
    }
    const db = loadWebDb();
    const idx = db.playlists.findIndex((p) => p.id === playlistId);
    if (idx === -1) return null;
    const updated: LibraryPlaylistRecord = { ...db.playlists[idx], ...updates, dateUpdated: Date.now() };
    db.playlists[idx] = updated;
    saveWebDb(db);
    return updated;
  },

  async deletePlaylist(playlistId: string): Promise<void> {
    if (isElectron() && window.electronAPI?.deleteLibraryPlaylist) {
      await window.electronAPI.deleteLibraryPlaylist(playlistId);
      return;
    }
    const db = loadWebDb();
    db.playlists = db.playlists.filter((p) => p.id !== playlistId);
    db.playlistVideos = db.playlistVideos.filter((pv) => pv.playlistId !== playlistId);
    saveWebDb(db);
  },

  async addToPlaylist(playlistId: string, videoIds: string[]): Promise<PlaylistVideoJoinRecord[]> {
    if (isElectron() && window.electronAPI?.addVideosToLibraryPlaylist) {
      return window.electronAPI.addVideosToLibraryPlaylist(playlistId, videoIds);
    }
    const db = loadWebDb();
    const existing = new Set(
      db.playlistVideos.filter((pv) => pv.playlistId === playlistId).map((pv) => pv.videoId)
    );
    let maxOrder = db.playlistVideos
      .filter((pv) => pv.playlistId === playlistId)
      .reduce((m, pv) => Math.max(m, pv.sortOrder), -1);
    const added: PlaylistVideoJoinRecord[] = [];
    for (const vidId of videoIds) {
      if (existing.has(vidId)) continue;
      maxOrder += 1;
      const rec: PlaylistVideoJoinRecord = {
        id: `pv_${playlistId}_${vidId}`,
        playlistId,
        videoId: vidId,
        sortOrder: maxOrder
      };
      db.playlistVideos.push(rec);
      existing.add(vidId);
      added.push(rec);
    }
    saveWebDb(db);
    return added;
  },

  async removeFromPlaylist(playlistId: string, videoId: string): Promise<void> {
    if (isElectron() && window.electronAPI?.removeVideoFromLibraryPlaylist) {
      await window.electronAPI.removeVideoFromLibraryPlaylist(playlistId, videoId);
      return;
    }
    const db = loadWebDb();
    db.playlistVideos = db.playlistVideos.filter(
      (pv) => !(pv.playlistId === playlistId && pv.videoId === videoId)
    );
    saveWebDb(db);
  },

  async reorderPlaylist(playlistId: string, orderedVideoIds: string[]): Promise<void> {
    if (isElectron() && window.electronAPI?.reorderLibraryPlaylist) {
      await window.electronAPI.reorderLibraryPlaylist(playlistId, orderedVideoIds);
      return;
    }
    const db = loadWebDb();
    const others = db.playlistVideos.filter((pv) => pv.playlistId !== playlistId);
    const existingMap = new Map(
      db.playlistVideos.filter((pv) => pv.playlistId === playlistId).map((pv) => [pv.videoId, pv])
    );
    const reordered: PlaylistVideoJoinRecord[] = [];
    orderedVideoIds.forEach((vidId, idx) => {
      const e = existingMap.get(vidId);
      if (e) reordered.push({ ...e, sortOrder: idx });
    });
    db.playlistVideos = [...others, ...reordered];
    saveWebDb(db);
  },

  async revealInFolder(filePath: string): Promise<boolean> {
    if (isElectron() && window.electronAPI?.revealInFolder) {
      return window.electronAPI.revealInFolder(filePath);
    }
    return false;
  },

  async seedSampleMovies(): Promise<LibraryVideoRecord[]> {
    const records = buildSeededSampleRecords();
    await libraryStore.upsertVideos(records);
    return records;
  }
};
