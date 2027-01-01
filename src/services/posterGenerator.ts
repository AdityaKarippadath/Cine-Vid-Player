import { LibraryVideoRecord } from '../shared/types';

export interface PosterExtractionResult {
  videoId: string;
  thumbnailDataUrl: string | null;
  duration: number;
  width: number;
  height: number;
  error?: boolean;
}

type QualityPreset = 'low' | 'medium' | 'high';

const QUALITY_MAP: Record<QualityPreset, { maxWidth: number; jpegQuality: number }> = {
  low: { maxWidth: 320, jpegQuality: 0.64 },
  medium: { maxWidth: 480, jpegQuality: 0.78 },
  high: { maxWidth: 640, jpegQuality: 0.88 }
};

function computeAverageLuminance(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number
): number {
  try {
    const data = ctx.getImageData(0, 0, width, height).data;
    const step = Math.max(4, Math.floor(data.length / 4000) * 4);
    let total = 0;
    let count = 0;
    for (let i = 0; i < data.length; i += step) {
      // Rec. 709 perceived luminance
      total += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      count += 1;
    }
    return count > 0 ? total / count : 0;
  } catch {
    return 128; // If pixel sampling blocked, assume frame is usable
  }
}

async function extractPosterAndMetadata(
  videoRecord: LibraryVideoRecord,
  quality: QualityPreset = 'medium'
): Promise<PosterExtractionResult> {
  const { maxWidth, jpegQuality } = QUALITY_MAP[quality];

  return new Promise<PosterExtractionResult>((resolve) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    video.autoplay = false;
    video.controls = false;
    if (!videoRecord.mediaUrl.startsWith('blob:') && !videoRecord.mediaUrl.startsWith('data:')) {
      video.crossOrigin = 'anonymous';
    }

    let settled = false;
    let overallTimer: ReturnType<typeof setTimeout> | null = null;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    const finish = (result: PosterExtractionResult) => {
      if (settled) return;
      settled = true;
      if (overallTimer) clearTimeout(overallTimer);
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch {
        // Ignore teardown issues
      }
      resolve(result);
    };

    overallTimer = setTimeout(() => {
      finish({
        videoId: videoRecord.id,
        thumbnailDataUrl: null,
        duration: video.duration && Number.isFinite(video.duration) ? video.duration : 0,
        width: video.videoWidth || 0,
        height: video.videoHeight || 0,
        error: true
      });
    }, 12000);

    video.onerror = () => {
      finish({
        videoId: videoRecord.id,
        thumbnailDataUrl: null,
        duration: 0,
        width: 0,
        height: 0,
        error: true
      });
    };

    video.onloadedmetadata = async () => {
      const duration = Number.isFinite(video.duration) ? video.duration : 0;
      const width = video.videoWidth || 0;
      const height = video.videoHeight || 0;

      if (!width || !height || !ctx) {
        finish({
          videoId: videoRecord.id,
          thumbnailDataUrl: null,
          duration,
          width,
          height,
          error: true
        });
        return;
      }

      const scale = Math.min(maxWidth / width, 1);
      const drawW = Math.max(1, Math.round(width * scale));
      const drawH = Math.max(1, Math.round(height * scale));
      canvas.width = drawW;
      canvas.height = drawH;

      // Candidate timestamps to avoid completely black opening/fade-in frames
      const candidates =
        duration <= 3
          ? [Math.max(0.1, duration * 0.25), Math.max(0.1, duration * 0.5)]
          : duration <= 12
            ? [duration * 0.15, duration * 0.4, duration * 0.65]
            : [duration * 0.12, duration * 0.25, duration * 0.4];

      let bestDataUrl: string | null = null;
      let bestLuminance = -1;

      for (const targetTime of candidates) {
        if (settled) return;
        const safeTarget = Math.max(0, Math.min(Math.max(0, duration - 0.1), targetTime));

        const seekOk = await new Promise<boolean>((res) => {
          const t = setTimeout(() => res(false), 3500);
          const onSeeked = () => {
            clearTimeout(t);
            video.removeEventListener('seeked', onSeeked);
            res(true);
          };
          video.addEventListener('seeked', onSeeked);
          try {
            video.currentTime = safeTarget;
          } catch {
            clearTimeout(t);
            video.removeEventListener('seeked', onSeeked);
            res(false);
          }
        });

        if (!seekOk || settled) continue;

        try {
          ctx.drawImage(video, 0, 0, drawW, drawH);
          const lum = computeAverageLuminance(ctx, drawW, drawH);
          const dataUrl = canvas.toDataURL('image/jpeg', jpegQuality);

          if (lum > bestLuminance) {
            bestLuminance = lum;
            bestDataUrl = dataUrl;
          }
          // Stop early once we find a well-lit representative frame
          if (lum >= 22) {
            break;
          }
        } catch {
          // Canvas tainted or decode error
          finish({
            videoId: videoRecord.id,
            thumbnailDataUrl: null,
            duration,
            width,
            height,
            error: true
          });
          return;
        }
      }

      finish({
        videoId: videoRecord.id,
        thumbnailDataUrl: bestDataUrl,
        duration,
        width,
        height,
        error: !bestDataUrl
      });
    };

    video.src = videoRecord.mediaUrl;
    try {
      video.load();
    } catch {
      finish({
        videoId: videoRecord.id,
        thumbnailDataUrl: null,
        duration: 0,
        width: 0,
        height: 0,
        error: true
      });
    }
  });
}

/**
 * Concurrency-limited background queue that extracts representative poster frames
 * (avoiding black intros) and video metadata without blocking UI rendering.
 */
export class PosterGenerationQueue {
  private queue: LibraryVideoRecord[] = [];
  private enqueuedIds = new Set<string>();
  private completedIds = new Set<string>();
  private activeCount = 0;
  private maxConcurrent = 2;
  private quality: QualityPreset = 'medium';
  private onComplete?: (result: PosterExtractionResult) => void;

  public configure(options: {
    maxConcurrent?: number;
    quality?: QualityPreset;
    onComplete?: (result: PosterExtractionResult) => void;
  }): void {
    if (options.maxConcurrent !== undefined) {
      this.maxConcurrent = Math.max(1, Math.min(4, options.maxConcurrent));
    }
    if (options.quality) {
      this.quality = options.quality;
    }
    if (options.onComplete) {
      this.onComplete = options.onComplete;
    }
  }

  public enqueue(videos: LibraryVideoRecord[]): void {
    for (const v of videos) {
      if (!v.mediaUrl || v.isMissing || v.thumbnailError) continue;
      // Skip if already has a generated thumbnail and known metadata
      if (v.thumbnailPath && v.duration > 0 && v.width > 0) continue;
      // Skip sample videos that already use curated external artwork
      if (v.isSample && v.posterPath) continue;
      if (this.enqueuedIds.has(v.id) || this.completedIds.has(v.id)) continue;
      this.enqueuedIds.add(v.id);
      this.queue.push(v);
    }
    this.pump();
  }

  public clear(): void {
    this.queue = [];
    this.enqueuedIds.clear();
  }

  private pump(): void {
    while (this.activeCount < this.maxConcurrent && this.queue.length > 0) {
      const next = this.queue.shift()!;
      this.activeCount += 1;
      extractPosterAndMetadata(next, this.quality)
        .then((result) => {
          this.completedIds.add(next.id);
          this.onComplete?.(result);
        })
        .catch(() => {
          this.completedIds.add(next.id);
          this.onComplete?.({
            videoId: next.id,
            thumbnailDataUrl: null,
            duration: 0,
            width: 0,
            height: 0,
            error: true
          });
        })
        .finally(() => {
          this.activeCount -= 1;
          this.enqueuedIds.delete(next.id);
          this.pump();
        });
    }
  }
}

export const posterQueue = new PosterGenerationQueue();
