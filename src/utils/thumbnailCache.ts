export const THUMBNAIL_PREVIEW_WIDTH = 180;
export const THUMBNAIL_PREVIEW_HEIGHT = 101;
export const DEFAULT_MAX_CACHE_ENTRIES = 160;
export const DEFAULT_MAX_CACHE_BYTES = 16 * 1024 * 1024; // 16 MB
export const MIN_SAMPLE_INTERVAL_SEC = 2;
export const MAX_SAMPLE_INTERVAL_SEC = 5;

export interface CachedThumbnail {
  key: string;
  videoKey: string;
  timestamp: number; // quantized bucket timestamp in seconds
  url: string; // object URL or data URL
  byteSize: number;
  isObjectUrl: boolean;
  createdAt: number;
}

export interface PreviewPosition {
  /** Center X position (px) of the clamped preview card relative to timeline left edge */
  cardCenterPx: number;
  /** Left X offset (px) of the card relative to timeline left edge */
  cardLeftPx: number;
  /** Cursor/caret X offset (px) relative to the preview card's left edge */
  caretOffsetPx: number;
  /** Raw cursor X position (px) clamped inside [0, timelineWidth] */
  cursorPx: number;
}

/**
 * Formats a timestamp strictly as HH:MM:SS for thumbnail hover previews.
 */
export function formatPreviewTimestamp(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return '00:00:00';
  }
  const totalSeconds = Math.floor(seconds);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  const pad = (n: number) => n.toString().padStart(2, '0');
  return `${pad(hours)}:${pad(minutes)}:${pad(secs)}`;
}

/**
 * Chooses a sensible thumbnail extraction interval between 2 and 5 seconds
 * based on video duration to balance scrub smoothness and decode overhead.
 * Very short videos (< 10s) use a finer 1s interval so scrubbing still shows distinct frames.
 */
export function getThumbnailInterval(duration: number): number {
  if (!Number.isFinite(duration) || duration <= 0) {
    return MIN_SAMPLE_INTERVAL_SEC;
  }
  if (duration < 10) {
    return Math.max(0.5, Number((duration / 10).toFixed(2)));
  }
  if (duration <= 180) {
    return 2;
  }
  if (duration <= 600) {
    return 3;
  }
  if (duration <= 1800) {
    return 4;
  }
  return MAX_SAMPLE_INTERVAL_SEC;
}

/**
 * Snaps a raw hover timestamp to the nearest valid bucket timestamp within [0, safeEnd].
 */
export function quantizeTimestamp(
  rawTime: number,
  duration: number,
  interval?: number
): number {
  if (!Number.isFinite(duration) || duration <= 0) {
    return 0;
  }
  const step = interval && interval > 0 ? interval : getThumbnailInterval(duration);
  // Keep end timestamp slightly before EOF so decoders reliably deliver a frame
  const safeEnd = duration > 0.25 ? Math.max(0, duration - 0.15) : Math.max(0, duration - 0.01);
  const clamped = Math.max(0, Math.min(safeEnd, Number.isFinite(rawTime) ? rawTime : 0));

  if (clamped >= safeEnd) {
    return Number(safeEnd.toFixed(2));
  }

  const bucket = Math.round(clamped / step) * step;
  const bounded = Math.max(0, Math.min(safeEnd, bucket));
  return Number(bounded.toFixed(2));
}

/**
 * Computes hover timestamp using the timeline geometry formula:
 * hoveredTime = (mouseX / timelineWidth) * videoDuration
 */
export function calculateHoverTime(
  mouseX: number,
  timelineWidth: number,
  duration: number
): number {
  if (
    !Number.isFinite(mouseX) ||
    !Number.isFinite(timelineWidth) ||
    timelineWidth <= 0 ||
    !Number.isFinite(duration) ||
    duration <= 0
  ) {
    return 0;
  }
  const clampedX = Math.max(0, Math.min(timelineWidth, mouseX));
  return (clampedX / timelineWidth) * duration;
}

/**
 * Calculates clamped horizontal coordinates for the floating thumbnail preview popup
 * so it tracks the cursor without overflowing the left/right edges of the timeline.
 */
export function calculatePreviewPosition(
  mouseX: number,
  timelineWidth: number,
  previewWidth: number = THUMBNAIL_PREVIEW_WIDTH,
  edgePadding: number = 0
): PreviewPosition {
  const safeWidth = Number.isFinite(timelineWidth) && timelineWidth > 0 ? timelineWidth : 0;
  const cursorPx = Math.max(0, Math.min(safeWidth, Number.isFinite(mouseX) ? mouseX : 0));

  if (safeWidth <= previewWidth + edgePadding * 2) {
    const cardLeftPx = Math.max(0, (safeWidth - previewWidth) / 2);
    const cardCenterPx = safeWidth / 2;
    const caretOffsetPx = Math.max(12, Math.min(previewWidth - 12, cursorPx - cardLeftPx));
    return { cardCenterPx, cardLeftPx, caretOffsetPx, cursorPx };
  }

  const half = previewWidth / 2;
  const minCenter = half + edgePadding;
  const maxCenter = safeWidth - half - edgePadding;
  const cardCenterPx = Math.max(minCenter, Math.min(maxCenter, cursorPx));
  const cardLeftPx = cardCenterPx - half;
  const caretOffsetPx = Math.max(12, Math.min(previewWidth - 12, cursorPx - cardLeftPx));

  return { cardCenterPx, cardLeftPx, caretOffsetPx, cursorPx };
}

/**
 * Builds a deterministic cache key from video identity and quantized bucket timestamp.
 */
export function buildThumbnailCacheKey(videoKey: string, bucketTimestamp: number): string {
  return `${videoKey}::${bucketTimestamp.toFixed(2)}`;
}

/**
 * Bounded LRU cache for extracted video thumbnails.
 * Automatically tracks total bytes and invokes an eviction callback so Object URLs are revoked.
 */
export class ThumbnailLRUCache {
  private readonly entries = new Map<string, CachedThumbnail>();
  private readonly maxEntries: number;
  private readonly maxBytes: number;
  private readonly onEvict?: (entry: CachedThumbnail) => void;
  private currentBytes = 0;

  constructor(options?: {
    maxEntries?: number;
    maxBytes?: number;
    onEvict?: (entry: CachedThumbnail) => void;
  }) {
    this.maxEntries = Math.max(1, options?.maxEntries ?? DEFAULT_MAX_CACHE_ENTRIES);
    this.maxBytes = Math.max(1024, options?.maxBytes ?? DEFAULT_MAX_CACHE_BYTES);
    this.onEvict = options?.onEvict;
  }

  get size(): number {
    return this.entries.size;
  }

  get totalBytes(): number {
    return this.currentBytes;
  }

  get(videoKey: string, bucketTimestamp: number): CachedThumbnail | null {
    const key = buildThumbnailCacheKey(videoKey, bucketTimestamp);
    const existing = this.entries.get(key);
    if (!existing) return null;

    // Refresh recency (move to end of Map)
    this.entries.delete(key);
    this.entries.set(key, existing);
    return existing;
  }

  has(videoKey: string, bucketTimestamp: number): boolean {
    return this.entries.has(buildThumbnailCacheKey(videoKey, bucketTimestamp));
  }

  set(
    videoKey: string,
    bucketTimestamp: number,
    url: string,
    byteSize: number,
    isObjectUrl: boolean
  ): CachedThumbnail {
    const key = buildThumbnailCacheKey(videoKey, bucketTimestamp);
    const existing = this.entries.get(key);
    if (existing) {
      this.currentBytes -= existing.byteSize;
      this.entries.delete(key);
      if (existing.url !== url) {
        this.onEvict?.(existing);
      }
    }

    const safeBytes = Math.max(0, Number.isFinite(byteSize) ? byteSize : 0);
    const entry: CachedThumbnail = {
      key,
      videoKey,
      timestamp: bucketTimestamp,
      url,
      byteSize: safeBytes,
      isObjectUrl,
      createdAt: Date.now()
    };

    this.entries.set(key, entry);
    this.currentBytes += safeBytes;
    this.evictIfNeeded();
    return entry;
  }

  /**
   * Returns the nearest cached thumbnail for the given video within `maxDistanceSec`.
   */
  findNearest(
    videoKey: string,
    targetTime: number,
    maxDistanceSec: number = 12
  ): CachedThumbnail | null {
    let best: CachedThumbnail | null = null;
    let bestDiff = Infinity;

    for (const entry of this.entries.values()) {
      if (entry.videoKey !== videoKey) continue;
      const diff = Math.abs(entry.timestamp - targetTime);
      if (diff <= maxDistanceSec && diff < bestDiff) {
        bestDiff = diff;
        best = entry;
      }
    }

    if (best) {
      // Touch entry for LRU freshness
      this.entries.delete(best.key);
      this.entries.set(best.key, best);
    }

    return best;
  }

  /**
   * Removes all cached entries for a specific video and invokes `onEvict` for each.
   */
  clearVideo(videoKey: string): void {
    const keysToRemove: string[] = [];
    for (const [key, entry] of this.entries.entries()) {
      if (entry.videoKey === videoKey) {
        keysToRemove.push(key);
      }
    }

    for (const key of keysToRemove) {
      const entry = this.entries.get(key);
      if (!entry) continue;
      this.entries.delete(key);
      this.currentBytes = Math.max(0, this.currentBytes - entry.byteSize);
      this.onEvict?.(entry);
    }
  }

  /**
   * Clears the entire cache and invokes `onEvict` for every removed entry.
   */
  clear(): void {
    const all = Array.from(this.entries.values());
    this.entries.clear();
    this.currentBytes = 0;
    for (const entry of all) {
      this.onEvict?.(entry);
    }
  }

  private evictIfNeeded(): void {
    while (
      this.entries.size > 0 &&
      (this.entries.size > this.maxEntries || this.currentBytes > this.maxBytes)
    ) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.entries.get(oldestKey);
      this.entries.delete(oldestKey);
      if (oldest) {
        this.currentBytes = Math.max(0, this.currentBytes - oldest.byteSize);
        this.onEvict?.(oldest);
      }
    }
  }
}
