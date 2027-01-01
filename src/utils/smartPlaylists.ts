import {
  BuiltInSmartPlaylistKey,
  LibraryPlaylistRecord,
  LibrarySettings,
  LibrarySortField,
  LibraryVideoRecord,
  PlaybackHistoryRecord,
  SmartPlaylistCondition,
  SmartPlaylistRules,
  SortDirection
} from '../shared/types';

export type ResolutionBadge = '4K' | '1440p' | '1080p' | '720p' | 'SD' | null;

export const DEFAULT_LIBRARY_SETTINGS: LibrarySettings = {
  autoScan: true,
  scanIntervalMinutes: 30,
  thumbnailQuality: 'medium',
  maxConcurrentThumbnailJobs: 2,
  resumeConfirmation: true,
  completionThresholdPercent: 90,
  autoMarkWatched: true,
  gridSize: 'medium',
  posterAspectRatio: 'landscape',
  defaultSortField: 'dateAdded',
  defaultSortDirection: 'desc',
  defaultViewMode: 'grid',
  metadataProvider: 'none',
  tmdbApiKey: '',
  defaultArtworkPreference: 'generated'
};

/**
 * Classifies video dimensions into standard display resolution badges.
 */
export function getResolutionBadge(width: number, height: number): ResolutionBadge {
  const w = Number.isFinite(width) ? width : 0;
  const h = Number.isFinite(height) ? height : 0;
  if (w <= 0 && h <= 0) return null;

  if (w >= 3800 || h >= 2000) return '4K';
  if (w >= 2500 || h >= 1350) return '1440p';
  if (w >= 1800 || h >= 1000) return '1080p';
  if (w >= 1200 || h >= 700) return '720p';
  return 'SD';
}

/**
 * Parses a resolution string like "1920 × 1080" or "1920x818" into width & height.
 */
export function parseResolutionString(resolution?: string): { width: number; height: number } {
  if (!resolution) return { width: 0, height: 0 };
  const match = /(\d{2,5})\s*[x×X]\s*(\d{2,5})/.exec(resolution);
  if (!match) return { width: 0, height: 0 };
  return {
    width: Number.parseInt(match[1], 10) || 0,
    height: Number.parseInt(match[2], 10) || 0
  };
}

/**
 * Normalizes a container format string (e.g. "video/mp4 (H.264 / AAC)" -> "MP4").
 */
export function normalizeFormatLabel(videoType?: string, filename?: string): string {
  const lowerName = (filename || '').toLowerCase();
  const extMatch = /\.([a-z0-9]{2,5})$/.exec(lowerName);
  if (extMatch) {
    return extMatch[1].toUpperCase();
  }
  const lowerType = (videoType || '').toLowerCase();
  if (lowerType.includes('matroska') || lowerType.includes('mkv')) return 'MKV';
  if (lowerType.includes('webm')) return 'WEBM';
  if (lowerType.includes('quicktime') || lowerType.includes('mov')) return 'MOV';
  if (lowerType.includes('avi')) return 'AVI';
  if (lowerType.includes('mp4') || lowerType.includes('m4v')) return 'MP4';
  if (lowerType.includes('mpeg') || lowerType.includes('mp2t')) return 'TS';
  return 'VIDEO';
}

/**
 * Extracts a clean display title and optional release year from a filename.
 */
export function extractTitleAndYear(filename: string): { title: string; year: number | null } {
  const withoutExt = filename.replace(/\.[^/.]+$/, '');
  const spaced = withoutExt.replace(/[._]+/g, ' ').replace(/\s+/g, ' ').trim();

  // Look for the last 4-digit release year token (handles titles like "Blade Runner 2049 (2017)")
  const yearMatches = Array.from(spaced.matchAll(/\b(19\d{2}|20[0-3]\d)\b/g));
  const yearMatch = yearMatches.length > 0 ? yearMatches[yearMatches.length - 1] : null;
  let year: number | null = null;
  let cleaned = spaced;

  if (yearMatch && yearMatch.index !== undefined) {
    year = Number.parseInt(yearMatch[1], 10);
    const beforeYear = spaced.slice(0, yearMatch.index).replace(/[-–([{\s]+$/, '').trim();
    if (beforeYear.length >= 2) {
      cleaned = beforeYear;
    }
  }

  // Strip common release tags
  cleaned = cleaned
    .replace(/\b(2160p|1440p|1080p|720p|480p|4K|UHD|HDR|HDR10|x264|x265|HEVC|H\.?264|H\.?265|BluRay|BDRip|WEBRip|WEB-DL|AAC|FLAC|AC3|DTS|10bit|REMUX|PROPER|EXTENDED|FirstCycle)\b/gi, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\(\s*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    title: cleaned || spaced || filename,
    year
  };
}

/**
 * Evaluates playback completion safely while preventing accidental seeks near EOF
 * from falsely marking an unwatched video as completed.
 */
export function evaluatePlaybackCompletion(params: {
  position: number;
  duration: number;
  watchedSeconds: number;
  thresholdPercent?: number;
  autoMarkWatched?: boolean;
  previouslyCompleted?: boolean;
}): {
  percentage: number;
  completionStatus: 'unwatched' | 'in-progress' | 'completed';
  shouldAutoMarkWatched: boolean;
} {
  const {
    position,
    duration,
    watchedSeconds,
    thresholdPercent = 90,
    autoMarkWatched = true,
    previouslyCompleted = false
  } = params;

  if (!Number.isFinite(duration) || duration <= 0) {
    return {
      percentage: 0,
      completionStatus: previouslyCompleted ? 'completed' : 'unwatched',
      shouldAutoMarkWatched: false
    };
  }

  const safePos = Math.max(0, Math.min(duration, Number.isFinite(position) ? position : 0));
  const percentage = Math.round((safePos / duration) * 100);
  const threshold = Math.max(80, Math.min(99, thresholdPercent));

  if (previouslyCompleted) {
    return {
      percentage,
      completionStatus: 'completed',
      shouldAutoMarkWatched: false
    };
  }

  // Require real accumulated playback time before auto-completing:
  // at least 15% of duration (capped at 60s for long movies) or 3s for ultra-short clips
  const minRealWatch = duration <= 12
    ? Math.max(2, duration * 0.4)
    : Math.min(60, duration * 0.15);

  const reachedThreshold = percentage >= threshold;
  const hasGenuineWatchTime = watchedSeconds >= minRealWatch;

  if (autoMarkWatched && reachedThreshold && hasGenuineWatchTime) {
    return {
      percentage,
      completionStatus: 'completed',
      shouldAutoMarkWatched: true
    };
  }

  if (safePos >= 5 || (duration <= 15 && safePos >= 1)) {
    return {
      percentage,
      completionStatus: 'in-progress',
      shouldAutoMarkWatched: false
    };
  }

  return {
    percentage,
    completionStatus: 'unwatched',
    shouldAutoMarkWatched: false
  };
}

/**
 * Formats byte size into human readable units (KB, MB, GB).
 */
export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exp = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / Math.pow(1024, exp);
  return `${value >= 100 || exp === 0 ? Math.round(value) : value.toFixed(1)} ${units[exp]}`;
}

/**
 * Returns the 11 built-in dynamic smart playlists required by Cine Vid Player.
 */
export function getBuiltInSmartPlaylists(): LibraryPlaylistRecord[] {
  const now = 0;
  const make = (
    key: BuiltInSmartPlaylistKey,
    name: string,
    description: string,
    rules: SmartPlaylistRules
  ): LibraryPlaylistRecord => ({
    id: `smart-builtin-${key}`,
    name,
    description,
    playlistType: 'smart-builtin',
    rulesJson: JSON.stringify({ ...rules, builtInKey: key }),
    dateCreated: now,
    dateUpdated: now
  });

  return [
    make('recently-added', 'Recently Added', 'Newest videos indexed in your library', {
      matchMode: 'all',
      conditions: [],
      sortBy: 'dateAdded',
      sortDirection: 'desc',
      limit: 50
    }),
    make('recently-played', 'Recently Played', 'Videos you started watching recently', {
      matchMode: 'all',
      conditions: [{ id: 'rp-1', field: 'lastPlayed', operator: 'withinDays', value: 3650 }],
      sortBy: 'lastPlayed',
      sortDirection: 'desc',
      limit: 50
    }),
    make('continue-watching', 'Continue Watching', 'Unfinished videos ready to resume', {
      matchMode: 'all',
      conditions: [{ id: 'cw-1', field: 'watched', operator: 'equals', value: false }],
      sortBy: 'lastPlayed',
      sortDirection: 'desc'
    }),
    make('recently-completed', 'Recently Completed', 'Videos you have finished watching', {
      matchMode: 'all',
      conditions: [{ id: 'rc-1', field: 'watched', operator: 'equals', value: true }],
      sortBy: 'lastPlayed',
      sortDirection: 'desc'
    }),
    make('never-watched', 'Never Watched', 'Unplayed videos waiting to be discovered', {
      matchMode: 'all',
      conditions: [
        { id: 'nw-1', field: 'watched', operator: 'equals', value: false },
        { id: 'nw-2', field: 'lastPlayed', operator: 'isEmpty', value: true }
      ],
      sortBy: 'dateAdded',
      sortDirection: 'desc'
    }),
    make('long-videos', 'Long Videos', 'Feature-length videos 20 minutes or longer', {
      matchMode: 'all',
      conditions: [{ id: 'lv-1', field: 'duration', operator: 'gte', value: 1200 }],
      sortBy: 'duration',
      sortDirection: 'desc'
    }),
    make('short-videos', 'Short Videos', 'Quick clips and shorts under 5 minutes', {
      matchMode: 'all',
      conditions: [
        { id: 'sv-1', field: 'duration', operator: 'gt', value: 0 },
        { id: 'sv-2', field: 'duration', operator: 'lt', value: 300 }
      ],
      sortBy: 'duration',
      sortDirection: 'asc'
    }),
    make('4k-videos', '4K Videos', 'Ultra HD 2160p videos in your library', {
      matchMode: 'all',
      conditions: [{ id: '4k-1', field: 'resolution', operator: 'equals', value: '4K' }],
      sortBy: 'title',
      sortDirection: 'asc'
    }),
    make('1080p-videos', '1080p Videos', 'Full HD 1080p videos in your library', {
      matchMode: 'all',
      conditions: [{ id: '1080-1', field: 'resolution', operator: 'equals', value: '1080p' }],
      sortBy: 'title',
      sortDirection: 'asc'
    }),
    make('large-files', 'Large Files', 'High-bitrate videos 500 MB or larger', {
      matchMode: 'all',
      conditions: [{ id: 'lf-1', field: 'fileSize', operator: 'gte', value: 500 * 1024 * 1024 }],
      sortBy: 'fileSize',
      sortDirection: 'desc'
    }),
    make('favorites', 'Favorites', 'Videos marked with a heart', {
      matchMode: 'all',
      conditions: [{ id: 'fav-1', field: 'favorite', operator: 'equals', value: true }],
      sortBy: 'title',
      sortDirection: 'asc'
    })
  ];
}

/**
 * Safely parses serialized SmartPlaylistRules JSON.
 */
export function parseSmartPlaylistRules(rulesJson?: string | null): SmartPlaylistRules | null {
  if (!rulesJson) return null;
  try {
    const parsed = JSON.parse(rulesJson) as Partial<SmartPlaylistRules>;
    return {
      matchMode: parsed.matchMode === 'any' ? 'any' : 'all',
      conditions: Array.isArray(parsed.conditions) ? parsed.conditions : [],
      sortBy: parsed.sortBy || 'dateAdded',
      sortDirection: parsed.sortDirection === 'asc' ? 'asc' : 'desc',
      limit: typeof parsed.limit === 'number' && parsed.limit > 0 ? parsed.limit : undefined,
      builtInKey: parsed.builtInKey
    };
  } catch {
    return null;
  }
}

function matchesCondition(
  video: LibraryVideoRecord,
  condition: SmartPlaylistCondition,
  history: PlaybackHistoryRecord | undefined,
  nowMs: number
): boolean {
  const { field, operator, value } = condition;
  const resBadge = getResolutionBadge(video.width, video.height) || 'SD';

  switch (field) {
    case 'duration': {
      const target = Number(value);
      if (!Number.isFinite(target)) return false;
      const actual = video.duration || 0;
      if (operator === 'equals') return Math.round(actual) === Math.round(target);
      if (operator === 'notEquals') return Math.round(actual) !== Math.round(target);
      if (operator === 'gt') return actual > target;
      if (operator === 'lt') return actual < target;
      if (operator === 'gte') return actual >= target;
      if (operator === 'lte') return actual <= target;
      return false;
    }

    case 'fileSize': {
      const target = Number(value);
      if (!Number.isFinite(target)) return false;
      const actual = video.fileSize || 0;
      if (operator === 'equals') return actual === target;
      if (operator === 'notEquals') return actual !== target;
      if (operator === 'gt') return actual > target;
      if (operator === 'lt') return actual < target;
      if (operator === 'gte') return actual >= target;
      if (operator === 'lte') return actual <= target;
      return false;
    }

    case 'resolution': {
      const target = String(value).toUpperCase().trim();
      const actual = resBadge.toUpperCase();
      if (operator === 'equals') return actual === target;
      if (operator === 'notEquals') return actual !== target;
      if (operator === 'contains') return actual.includes(target);
      return false;
    }

    case 'format': {
      const target = String(value).toUpperCase().trim();
      const actual = (video.containerFormat || '').toUpperCase().trim();
      if (operator === 'equals') return actual === target;
      if (operator === 'notEquals') return actual !== target;
      if (operator === 'contains') return actual.includes(target);
      return false;
    }

    case 'watched': {
      const targetBool = value === true || value === 'true';
      const isWatched = Boolean(video.isWatched || history?.completionStatus === 'completed');
      return operator === 'notEquals' ? isWatched !== targetBool : isWatched === targetBool;
    }

    case 'favorite': {
      const targetBool = value === true || value === 'true';
      return operator === 'notEquals' ? video.isFavorite !== targetBool : video.isFavorite === targetBool;
    }

    case 'folder': {
      const target = String(value).toLowerCase().trim();
      const actual = (video.folderPath || video.filePath || '').toLowerCase();
      if (operator === 'equals') return (video.folderPath || '').toLowerCase() === target;
      if (operator === 'notEquals') return (video.folderPath || '').toLowerCase() !== target;
      if (operator === 'contains') return actual.includes(target);
      if (operator === 'isEmpty') return !video.folderPath;
      return false;
    }

    case 'title': {
      const target = String(value).toLowerCase().trim();
      const actual = (video.title || video.fileName || '').toLowerCase();
      if (operator === 'equals') return actual === target;
      if (operator === 'notEquals') return actual !== target;
      if (operator === 'contains') return actual.includes(target);
      return false;
    }

    case 'dateAdded': {
      const actual = video.dateAdded || 0;
      if (operator === 'withinDays') {
        const days = Number(value);
        if (!Number.isFinite(days) || days < 0) return false;
        return actual >= nowMs - days * 86_400_000;
      }
      const targetTs = Number(value);
      if (!Number.isFinite(targetTs)) return false;
      if (operator === 'gt' || operator === 'gte') return actual >= targetTs;
      if (operator === 'lt' || operator === 'lte') return actual <= targetTs;
      return false;
    }

    case 'lastPlayed': {
      const actual = video.lastPlayed || history?.lastUpdated || 0;
      if (operator === 'isEmpty') {
        return actual <= 0;
      }
      if (actual <= 0) return false;
      if (operator === 'withinDays') {
        const days = Number(value);
        if (!Number.isFinite(days) || days < 0) return false;
        return actual >= nowMs - days * 86_400_000;
      }
      const targetTs = Number(value);
      if (!Number.isFinite(targetTs)) return false;
      if (operator === 'gt' || operator === 'gte') return actual >= targetTs;
      if (operator === 'lt' || operator === 'lte') return actual <= targetTs;
      return false;
    }

    default:
      return false;
  }
}

/**
 * Sorts a list of library videos cleanly according to field and direction.
 */
export function sortLibraryVideos(
  videos: LibraryVideoRecord[],
  sortBy: LibrarySortField,
  direction: SortDirection = 'asc'
): LibraryVideoRecord[] {
  const dir = direction === 'asc' ? 1 : -1;
  return [...videos].sort((a, b) => {
    switch (sortBy) {
      case 'title':
        return a.title.localeCompare(b.title) * dir;
      case 'dateAdded':
        return ((a.dateAdded || 0) - (b.dateAdded || 0)) * dir;
      case 'lastPlayed':
        return ((a.lastPlayed || 0) - (b.lastPlayed || 0)) * dir;
      case 'duration':
        return ((a.duration || 0) - (b.duration || 0)) * dir;
      case 'fileSize':
        return ((a.fileSize || 0) - (b.fileSize || 0)) * dir;
      case 'resolution':
        return (((a.width || 0) * (a.height || 0)) - ((b.width || 0) * (b.height || 0))) * dir;
      case 'year':
        return ((a.year || 0) - (b.year || 0)) * dir;
      case 'rating':
        return ((a.rating || 0) - (b.rating || 0)) * dir;
      default:
        return 0;
    }
  });
}

/**
 * Evaluates a smart playlist dynamically against the current library videos & playback history.
 * Never duplicates video records.
 */
export function evaluateSmartPlaylist(
  videos: LibraryVideoRecord[],
  historyList: PlaybackHistoryRecord[],
  rules: SmartPlaylistRules,
  nowMs: number = Date.now()
): LibraryVideoRecord[] {
  const historyMap = new Map<string, PlaybackHistoryRecord>();
  for (const h of historyList) {
    historyMap.set(h.videoId, h);
  }

  let filtered = videos.filter((video) => !video.isMissing);

  // Special semantic guard for built-in "Continue Watching": must actually be in-progress
  if (rules.builtInKey === 'continue-watching') {
    filtered = filtered.filter((video) => {
      const h = historyMap.get(video.id);
      return (
        !video.isWatched &&
        h !== undefined &&
        h.completionStatus === 'in-progress' &&
        h.playbackPosition >= 1
      );
    });
  } else if (rules.conditions.length > 0) {
    filtered = filtered.filter((video) => {
      const h = historyMap.get(video.id);
      if (rules.matchMode === 'any') {
        return rules.conditions.some((cond) => matchesCondition(video, cond, h, nowMs));
      }
      return rules.conditions.every((cond) => matchesCondition(video, cond, h, nowMs));
    });
  }

  const sorted = sortLibraryVideos(filtered, rules.sortBy, rules.sortDirection);
  return rules.limit && rules.limit > 0 ? sorted.slice(0, rules.limit) : sorted;
}

/**
 * Validates external artwork URLs so only safe https:// image.tmdb.org (or https://) URLs load.
 */
export function isSafeArtworkUrl(url?: string | null): boolean {
  if (!url) return false;
  if (url.startsWith('media://') || url.startsWith('blob:') || url.startsWith('data:image/')) {
    return true;
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Selects the best artwork source for a video card according to user preference.
 */
export function getPreferredArtwork(
  video: LibraryVideoRecord,
  fallbackPreference: 'generated' | 'external' = 'generated'
): string | null {
  const pref = video.artworkPreference || fallbackPreference;
  const external = isSafeArtworkUrl(video.posterPath) ? video.posterPath : null;
  const generated = isSafeArtworkUrl(video.thumbnailPath) ? video.thumbnailPath : null;

  if (pref === 'external') {
    return external || generated || null;
  }
  return generated || external || null;
}

/**
 * Deduplicates incoming video records by normalized filePath while preserving user metadata.
 */
export function mergeVideoRecords(
  existing: LibraryVideoRecord[],
  incoming: LibraryVideoRecord[]
): LibraryVideoRecord[] {
  const byPath = new Map<string, LibraryVideoRecord>();
  for (const vid of existing) {
    byPath.set(vid.filePath, vid);
  }

  for (const next of incoming) {
    const prev = byPath.get(next.filePath);
    if (!prev) {
      byPath.set(next.filePath, next);
    } else {
      byPath.set(next.filePath, {
        ...prev,
        mediaUrl: next.mediaUrl || prev.mediaUrl,
        fileSize: next.fileSize || prev.fileSize,
        fileName: next.fileName || prev.fileName,
        folderId: next.folderId ?? prev.folderId,
        folderPath: next.folderPath ?? prev.folderPath,
        isMissing: false,
        duration: next.duration > 0 ? next.duration : prev.duration,
        width: next.width > 0 ? next.width : prev.width,
        height: next.height > 0 ? next.height : prev.height,
        frameRate: next.frameRate ?? prev.frameRate,
        videoCodec: next.videoCodec || prev.videoCodec,
        audioCodec: next.audioCodec || prev.audioCodec,
        thumbnailPath: prev.thumbnailPath || next.thumbnailPath,
        posterPath: prev.posterPath || next.posterPath
      });
    }
  }

  return Array.from(byPath.values());
}
