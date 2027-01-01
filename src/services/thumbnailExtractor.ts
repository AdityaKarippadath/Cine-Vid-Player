import {
  THUMBNAIL_PREVIEW_WIDTH,
  THUMBNAIL_PREVIEW_HEIGHT,
  CachedThumbnail,
  ThumbnailLRUCache,
  buildThumbnailCacheKey,
  calculateHoverTime,
  calculatePreviewPosition,
  formatPreviewTimestamp,
  getThumbnailInterval,
  quantizeTimestamp
} from '../utils/thumbnailCache';

export type ThumbnailRequestStatus = 'ready' | 'loading' | 'error';

export interface ThumbnailResult {
  status: ThumbnailRequestStatus;
  url: string | null;
  bucketTime: number;
  isExact: boolean;
  error?: string;
}

interface PendingSeekRequest {
  videoKey: string;
  videoUrl: string;
  bucketTime: number;
  resolve: (result: ThumbnailResult) => void;
}

const SEEK_TIMEOUT_MS = 4500;
const METADATA_TIMEOUT_MS = 8000;
const JPEG_QUALITY = 0.78;
const MAX_OUTPUT_WIDTH = THUMBNAIL_PREVIEW_WIDTH * 2; // 2x crispness for Retina/HiDPI displays (360x202)
const MAX_OUTPUT_HEIGHT = THUMBNAIL_PREVIEW_HEIGHT * 2;

function revokeIfObjectUrl(entry: CachedThumbnail): void {
  if (entry.isObjectUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    try {
      URL.revokeObjectURL(entry.url);
    } catch {
      // Ignore revoke failures during teardown
    }
  }
}

/**
 * Dedicated offscreen video frame extractor for timeline thumbnail scrubbing.
 *
 * Uses ONE hidden HTMLVideoElement (`preload="metadata"`) and ONE reusable HTMLCanvasElement,
 * completely isolated from the main playback video element. Requests are serialized with
 * latest-wins prioritization so rapid scrubbing over large 1080p/4K files never piles up seeks.
 */
export class VideoThumbnailExtractor {
  private video: HTMLVideoElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;

  private activeVideoKey: string | null = null;
  private activeVideoUrl: string | null = null;
  private isMetadataLoaded = false;
  private metadataFailed = false;
  private isDisposed = false;
  private corsDisabledForUrl = false;
  private generation = 0;

  private activeRequest: PendingSeekRequest | null = null;
  private queuedRequest: PendingSeekRequest | null = null;
  private inFlightKeys = new Map<string, Promise<ThumbnailResult>>();
  private failedBuckets = new Map<string, number>(); // key -> retryAfterTimestamp

  private seekTimer: ReturnType<typeof setTimeout> | null = null;
  private metadataTimer: ReturnType<typeof setTimeout> | null = null;
  private metadataWaiters: Array<(ok: boolean) => void> = [];

  private readonly cache: ThumbnailLRUCache;

  // Bound event listeners for clean removal
  private readonly handleLoadedMetadata = () => this.onMetadataLoaded();
  private readonly handleSeeked = () => this.onVideoSeeked();
  private readonly handleError = () => this.onVideoError();

  constructor(options?: { maxEntries?: number; maxBytes?: number }) {
    this.cache = new ThumbnailLRUCache({
      maxEntries: options?.maxEntries,
      maxBytes: options?.maxBytes,
      onEvict: revokeIfObjectUrl
    });
  }

  /**
   * Binds the extractor to a video source. Switching videos cancels pending seeks,
   * clears stale failure state, and revokes cached thumbnails for the previous video
   * to keep memory usage bounded.
   */
  public setSource(videoKey: string | null, videoUrl: string | null): void {
    if (this.isDisposed) return;

    if (videoKey === this.activeVideoKey && videoUrl === this.activeVideoUrl) {
      return;
    }

    const previousKey = this.activeVideoKey;
    this.generation += 1;
    this.cancelPendingWork('Source changed');
    this.failedBuckets.clear();
    this.inFlightKeys.clear();

    if (previousKey && previousKey !== videoKey) {
      this.cache.clearVideo(previousKey);
    }

    this.activeVideoKey = videoKey;
    this.activeVideoUrl = videoUrl;
    this.isMetadataLoaded = false;
    this.metadataFailed = false;
    this.corsDisabledForUrl = false;

    if (!videoKey || !videoUrl) {
      this.resetVideoElement();
      return;
    }

    this.ensureVideoElement();
    this.loadSourceIntoHiddenVideo(videoUrl);
  }

  /**
   * Synchronous lookup for the exact bucket thumbnail or closest cached frame.
   */
  public getBestCachedThumbnail(
    videoKey: string,
    rawTime: number,
    duration: number
  ): { entry: CachedThumbnail | null; isExact: boolean; bucketTime: number } {
    const interval = getThumbnailInterval(duration);
    const bucketTime = quantizeTimestamp(rawTime, duration, interval);

    const exact = this.cache.get(videoKey, bucketTime);
    if (exact) {
      return { entry: exact, isExact: true, bucketTime };
    }

    const nearest = this.cache.findNearest(videoKey, bucketTime, Math.max(8, interval * 3));
    return { entry: nearest, isExact: false, bucketTime };
  }

  /**
   * Requests extraction of a video frame for the given timestamp.
   * Deduplicates identical buckets and supersedes stale queued requests on rapid movement.
   */
  public requestThumbnail(
    videoKey: string,
    videoUrl: string,
    rawTime: number,
    duration: number
  ): Promise<ThumbnailResult> {
    if (this.isDisposed || !videoKey || !videoUrl || !Number.isFinite(duration) || duration <= 0) {
      return Promise.resolve({
        status: 'error',
        url: null,
        bucketTime: 0,
        isExact: false,
        error: 'Video metadata unavailable'
      });
    }

    if (this.activeVideoKey !== videoKey || this.activeVideoUrl !== videoUrl) {
      this.setSource(videoKey, videoUrl);
    }

    const interval = getThumbnailInterval(duration);
    const bucketTime = quantizeTimestamp(rawTime, duration, interval);
    const cacheKey = buildThumbnailCacheKey(videoKey, bucketTime);

    // 1. Immediate cache hit
    const cached = this.cache.get(videoKey, bucketTime);
    if (cached) {
      return Promise.resolve({
        status: 'ready',
        url: cached.url,
        bucketTime,
        isExact: true
      });
    }

    // 2. Backoff for recently failed bucket (avoids hammering broken streams)
    const retryAfter = this.failedBuckets.get(cacheKey);
    if (retryAfter && Date.now() < retryAfter) {
      return Promise.resolve({
        status: 'error',
        url: null,
        bucketTime,
        isExact: false,
        error: 'Frame preview unavailable'
      });
    }

    // 3. Deduplicate if this exact bucket is already being processed
    const existingPromise = this.inFlightKeys.get(cacheKey);
    if (existingPromise) {
      return existingPromise;
    }

    // 4. If metadata already failed permanently for this video, fail fast
    if (this.metadataFailed) {
      return Promise.resolve({
        status: 'error',
        url: null,
        bucketTime,
        isExact: false,
        error: 'Preview unavailable for this media format'
      });
    }

    // 5. Enqueue as latest-wins request
    const requestPromise = new Promise<ThumbnailResult>((resolve) => {
      if (this.queuedRequest) {
        const droppedKey = buildThumbnailCacheKey(
          this.queuedRequest.videoKey,
          this.queuedRequest.bucketTime
        );
        this.inFlightKeys.delete(droppedKey);
        this.queuedRequest.resolve({
          status: 'loading',
          url: null,
          bucketTime: this.queuedRequest.bucketTime,
          isExact: false
        });
      }

      this.queuedRequest = {
        videoKey,
        videoUrl,
        bucketTime,
        resolve
      };
    });

    this.inFlightKeys.set(cacheKey, requestPromise);
    this.drainQueue();
    return requestPromise;
  }

  /**
   * Cancels any queued (not yet active) hover extraction request when mouse leaves the seek bar.
   */
  public cancelQueued(): void {
    if (!this.queuedRequest) return;
    const dropped = this.queuedRequest;
    this.queuedRequest = null;
    const droppedKey = buildThumbnailCacheKey(dropped.videoKey, dropped.bucketTime);
    this.inFlightKeys.delete(droppedKey);
    dropped.resolve({
      status: 'loading',
      url: null,
      bucketTime: dropped.bucketTime,
      isExact: false
    });
  }

  /**
   * Releases all DOM resources, listeners, timers, and cached object URLs.
   */
  public dispose(): void {
    if (this.isDisposed) return;
    this.isDisposed = true;
    this.generation += 1;

    this.cancelPendingWork('Extractor disposed');
    this.resetVideoElement();
    this.cache.clear();
    this.inFlightKeys.clear();
    this.failedBuckets.clear();

    if (this.video) {
      this.video.removeEventListener('loadedmetadata', this.handleLoadedMetadata);
      this.video.removeEventListener('seeked', this.handleSeeked);
      this.video.removeEventListener('error', this.handleError);
      this.video = null;
    }

    this.canvas = null;
    this.ctx = null;
  }

  private ensureVideoElement(): void {
    if (this.video || typeof document === 'undefined') return;

    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    video.defaultMuted = true;
    video.disablePictureInPicture = true;
    video.crossOrigin = 'anonymous';
    // Prevent accidental audio/autoplay side effects
    video.autoplay = false;
    video.controls = false;

    video.addEventListener('loadedmetadata', this.handleLoadedMetadata);
    video.addEventListener('seeked', this.handleSeeked);
    video.addEventListener('error', this.handleError);

    this.video = video;
  }

  private ensureCanvas(targetWidth: number, targetHeight: number): HTMLCanvasElement | null {
    if (typeof document === 'undefined') return null;

    if (!this.canvas) {
      this.canvas = document.createElement('canvas');
      this.ctx = this.canvas.getContext('2d', { alpha: false });
    }

    if (this.canvas.width !== targetWidth || this.canvas.height !== targetHeight) {
      this.canvas.width = targetWidth;
      this.canvas.height = targetHeight;
    }

    return this.canvas;
  }

  private loadSourceIntoHiddenVideo(url: string): void {
    const video = this.video;
    if (!video) return;

    this.clearMetadataTimer();
    this.isMetadataLoaded = false;
    this.metadataFailed = false;

    const shouldUseCors = this.shouldUseCrossOrigin(url) && !this.corsDisabledForUrl;
    if (shouldUseCors) {
      video.crossOrigin = 'anonymous';
    } else {
      video.removeAttribute('crossorigin');
    }

    video.preload = 'metadata';
    video.src = url;
    try {
      video.load();
    } catch {
      // Some browsers throw synchronously on malformed URLs
      this.onVideoError();
      return;
    }

    this.metadataTimer = setTimeout(() => {
      if (!this.isMetadataLoaded && !this.isDisposed) {
        this.metadataFailed = true;
        this.resolveMetadataWaiters(false);
      }
    }, METADATA_TIMEOUT_MS);
  }

  private shouldUseCrossOrigin(url: string): boolean {
    if (url.startsWith('blob:') || url.startsWith('data:')) {
      return false;
    }
    // media:// scheme supports CORS via mediaProtocol.ts and requires anonymous for canvas capture
    if (url.startsWith('media:')) {
      return true;
    }
    // HTTP/HTTPS URLs need anonymous CORS to avoid tainted canvas
    return /^https?:\/\//i.test(url);
  }

  private resetVideoElement(): void {
    this.clearMetadataTimer();
    this.clearSeekTimer();
    if (!this.video) return;
    try {
      this.video.pause();
      this.video.removeAttribute('src');
      this.video.load();
    } catch {
      // Ignore cleanup errors
    }
  }

  private onMetadataLoaded(): void {
    this.clearMetadataTimer();
    if (this.isDisposed || !this.video) return;

    if (this.video.videoWidth === 0 || this.video.videoHeight === 0) {
      this.metadataFailed = true;
      this.resolveMetadataWaiters(false);
      return;
    }

    this.isMetadataLoaded = true;
    this.metadataFailed = false;
    this.resolveMetadataWaiters(true);
    this.drainQueue();
  }

  private onVideoError(): void {
    this.clearMetadataTimer();
    if (this.isDisposed) return;

    // If a remote HTTP stream failed with CORS enabled, mark failure cleanly
    // (dropping CORS would just taint the canvas, preventing frame capture anyway).
    if (!this.isMetadataLoaded) {
      this.metadataFailed = true;
      this.resolveMetadataWaiters(false);
    }

    if (this.activeRequest) {
      const req = this.activeRequest;
      this.finishActiveRequest({
        status: 'error',
        url: null,
        bucketTime: req.bucketTime,
        isExact: false,
        error: 'Unable to decode preview frame'
      }, true);
    }
  }

  private drainQueue(): void {
    if (this.isDisposed || this.activeRequest || !this.queuedRequest) return;

    const next = this.queuedRequest;
    this.queuedRequest = null;

    if (next.videoKey !== this.activeVideoKey || next.videoUrl !== this.activeVideoUrl) {
      const key = buildThumbnailCacheKey(next.videoKey, next.bucketTime);
      this.inFlightKeys.delete(key);
      next.resolve({
        status: 'loading',
        url: null,
        bucketTime: next.bucketTime,
        isExact: false
      });
      return;
    }

    this.activeRequest = next;
    const reqGen = this.generation;

    if (this.isMetadataLoaded) {
      this.performSeek(next);
    } else if (this.metadataFailed) {
      this.finishActiveRequest({
        status: 'error',
        url: null,
        bucketTime: next.bucketTime,
        isExact: false,
        error: 'Preview unavailable'
      }, true);
    } else {
      this.waitForMetadata().then((ok) => {
        if (this.isDisposed || reqGen !== this.generation || this.activeRequest !== next) {
          return;
        }
        if (ok) {
          this.performSeek(next);
        } else {
          this.finishActiveRequest({
            status: 'error',
            url: null,
            bucketTime: next.bucketTime,
            isExact: false,
            error: 'Metadata load timed out'
          }, true);
        }
      });
    }
  }

  private waitForMetadata(): Promise<boolean> {
    if (this.isMetadataLoaded) return Promise.resolve(true);
    if (this.metadataFailed) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      this.metadataWaiters.push(resolve);
    });
  }

  private resolveMetadataWaiters(ok: boolean): void {
    if (this.metadataWaiters.length === 0) return;
    const waiters = this.metadataWaiters.splice(0);
    for (const waiter of waiters) {
      waiter(ok);
    }
  }

  private performSeek(req: PendingSeekRequest): void {
    const video = this.video;
    if (!video || this.isDisposed) {
      this.finishActiveRequest({
        status: 'error',
        url: null,
        bucketTime: req.bucketTime,
        isExact: false,
        error: 'Extractor unavailable'
      }, false);
      return;
    }

    this.clearSeekTimer();

    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : req.bucketTime;
    const safeTarget = Math.max(0, Math.min(Math.max(0, duration - 0.05), req.bucketTime));

    // If the hidden video is already parked on the target frame with decoded pixel data
    if (Math.abs(video.currentTime - safeTarget) < 0.04 && video.readyState >= 2) {
      this.captureCurrentFrame(req);
      return;
    }

    this.seekTimer = setTimeout(() => {
      if (this.activeRequest === req) {
        this.finishActiveRequest({
          status: 'error',
          url: null,
          bucketTime: req.bucketTime,
          isExact: false,
          error: 'Frame seek timed out'
        }, true);
      }
    }, SEEK_TIMEOUT_MS);

    try {
      video.currentTime = safeTarget;
    } catch {
      this.finishActiveRequest({
        status: 'error',
        url: null,
        bucketTime: req.bucketTime,
        isExact: false,
        error: 'Seek failed'
      }, true);
    }
  }

  private onVideoSeeked(): void {
    if (this.isDisposed || !this.activeRequest) return;
    this.clearSeekTimer();
    this.captureCurrentFrame(this.activeRequest);
  }

  private async captureCurrentFrame(req: PendingSeekRequest): Promise<void> {
    const video = this.video;
    const reqGen = this.generation;

    if (!video || this.isDisposed || reqGen !== this.generation || this.activeRequest !== req) {
      return;
    }

    const srcW = video.videoWidth;
    const srcH = video.videoHeight;
    if (!srcW || !srcH) {
      this.finishActiveRequest({
        status: 'error',
        url: null,
        bucketTime: req.bucketTime,
        isExact: false,
        error: 'Video frame dimensions unavailable'
      }, true);
      return;
    }

    // Preserve aspect ratio while fitting within MAX_OUTPUT_WIDTH x MAX_OUTPUT_HEIGHT
    const scale = Math.min(MAX_OUTPUT_WIDTH / srcW, MAX_OUTPUT_HEIGHT / srcH, 1);
    const drawW = Math.max(1, Math.round(srcW * scale));
    const drawH = Math.max(1, Math.round(srcH * scale));

    const canvas = this.ensureCanvas(drawW, drawH);
    const ctx = this.ctx;
    if (!canvas || !ctx) {
      this.finishActiveRequest({
        status: 'error',
        url: null,
        bucketTime: req.bucketTime,
        isExact: false,
        error: 'Canvas context unavailable'
      }, true);
      return;
    }

    try {
      ctx.drawImage(video, 0, 0, drawW, drawH);

      const blob = await new Promise<Blob | null>((resolve) => {
        try {
          canvas.toBlob((b) => resolve(b), 'image/jpeg', JPEG_QUALITY);
        } catch {
          resolve(null);
        }
      });

      if (this.isDisposed || reqGen !== this.generation || this.activeRequest !== req) {
        return;
      }

      if (blob && blob.size > 0) {
        const objectUrl = URL.createObjectURL(blob);
        this.cache.set(req.videoKey, req.bucketTime, objectUrl, blob.size, true);
        this.finishActiveRequest({
          status: 'ready',
          url: objectUrl,
          bucketTime: req.bucketTime,
          isExact: true
        }, false);
        return;
      }

      // Fallback to dataURL if toBlob returned null
      const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
      const estimatedBytes = Math.ceil((dataUrl.length * 3) / 4);
      this.cache.set(req.videoKey, req.bucketTime, dataUrl, estimatedBytes, false);
      this.finishActiveRequest({
        status: 'ready',
        url: dataUrl,
        bucketTime: req.bucketTime,
        isExact: true
      }, false);
    } catch {
      // Tainted canvas (CORS restriction) or decode failure — never break playback
      this.finishActiveRequest({
        status: 'error',
        url: null,
        bucketTime: req.bucketTime,
        isExact: false,
        error: 'Preview blocked by media permissions'
      }, true);
    }
  }

  private finishActiveRequest(result: ThumbnailResult, recordFailureBackoff: boolean): void {
    const req = this.activeRequest;
    this.activeRequest = null;
    this.clearSeekTimer();

    if (req) {
      const key = buildThumbnailCacheKey(req.videoKey, req.bucketTime);
      this.inFlightKeys.delete(key);
      if (recordFailureBackoff) {
        this.failedBuckets.set(key, Date.now() + 8000);
      } else if (result.status === 'ready') {
        this.failedBuckets.delete(key);
      }
      req.resolve(result);
    }

    this.drainQueue();
  }

  private cancelPendingWork(reason: string): void {
    this.clearSeekTimer();
    this.clearMetadataTimer();
    this.resolveMetadataWaiters(false);

    if (this.activeRequest) {
      const req = this.activeRequest;
      this.activeRequest = null;
      req.resolve({
        status: 'loading',
        url: null,
        bucketTime: req.bucketTime,
        isExact: false,
        error: reason
      });
    }

    if (this.queuedRequest) {
      const req = this.queuedRequest;
      this.queuedRequest = null;
      req.resolve({
        status: 'loading',
        url: null,
        bucketTime: req.bucketTime,
        isExact: false,
        error: reason
      });
    }
  }

  private clearSeekTimer(): void {
    if (this.seekTimer !== null) {
      clearTimeout(this.seekTimer);
      this.seekTimer = null;
    }
  }

  private clearMetadataTimer(): void {
    if (this.metadataTimer !== null) {
      clearTimeout(this.metadataTimer);
      this.metadataTimer = null;
    }
  }
}

export {
  THUMBNAIL_PREVIEW_WIDTH,
  THUMBNAIL_PREVIEW_HEIGHT,
  calculateHoverTime,
  calculatePreviewPosition,
  formatPreviewTimestamp,
  getThumbnailInterval,
  quantizeTimestamp
};
