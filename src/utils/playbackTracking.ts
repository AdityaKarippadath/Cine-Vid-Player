import { LibraryVideoRecord, PlaybackHistoryRecord } from '../shared/types';

export const PLAYBACK_SAVE_INTERVAL_MS = 7000;
export const PLAYBACK_POSITION_EPSILON_SEC = 1.0;
export const PLAYBACK_PAUSE_EPSILON_SEC = 0.5;
export const PLAYBACK_DURATION_EPSILON_SEC = 1.0;
export const PLAYBACK_WATCHED_EPSILON_SEC = 5.0;
export const VIDEO_LAST_PLAYED_EPSILON_MS = 5000;

export interface PlaybackChangeOptions {
  force?: boolean;
  positionThresholdSec?: number;
  watchedThresholdSec?: number;
}

export interface SavePlaybackOptions extends PlaybackChangeOptions {}

export interface PlaybackSaveResult {
  saved: boolean;
  record: PlaybackHistoryRecord | null;
  reason?: 'unchanged' | 'stale' | 'error' | 'committed';
}

/**
 * Normalizes a playback history record so numeric fields are finite and non-negative.
 */
export function normalizePlaybackRecord(record: PlaybackHistoryRecord): PlaybackHistoryRecord {
  return {
    id: record.id || `ph_${record.videoId}`,
    videoId: record.videoId,
    playbackPosition: Number.isFinite(record.playbackPosition)
      ? Math.max(0, record.playbackPosition)
      : 0,
    duration: Number.isFinite(record.duration) ? Math.max(0, record.duration) : 0,
    watchedSeconds: Number.isFinite(record.watchedSeconds)
      ? Math.max(0, record.watchedSeconds)
      : 0,
    completionStatus: record.completionStatus,
    lastUpdated: Number.isFinite(record.lastUpdated) && record.lastUpdated > 0
      ? record.lastUpdated
      : Date.now()
  };
}

/**
 * Determines whether a new playback record represents a meaningful change
 * compared to the previous record for the same video.
 * Rejects stale updates whose lastUpdated timestamp is older than the previous record.
 */
export function hasMeaningfulPlaybackChange(
  prev: PlaybackHistoryRecord | undefined,
  next: PlaybackHistoryRecord,
  options?: PlaybackChangeOptions
): boolean {
  if (!prev) return true;
  if (prev.videoId !== next.videoId) return true;

  // Guard against stale async writes overwriting newer progress
  if (next.lastUpdated < prev.lastUpdated) {
    return false;
  }

  // Completion status transitions must always persist immediately
  if (prev.completionStatus !== next.completionStatus) {
    return true;
  }

  if (options?.force) {
    return true;
  }

  const posThreshold = options?.positionThresholdSec ?? PLAYBACK_POSITION_EPSILON_SEC;
  if (Math.abs(next.playbackPosition - prev.playbackPosition) >= posThreshold) {
    return true;
  }

  if (
    next.duration > 0 &&
    Math.abs(next.duration - prev.duration) > PLAYBACK_DURATION_EPSILON_SEC
  ) {
    return true;
  }

  const watchedThreshold = options?.watchedThresholdSec ?? PLAYBACK_WATCHED_EPSILON_SEC;
  if (next.watchedSeconds - prev.watchedSeconds >= watchedThreshold) {
    return true;
  }

  return false;
}

/**
 * Computes the minimal patch to apply to a LibraryVideoRecord after a playback save,
 * or returns null when no metadata field meaningfully changed (preventing full library re-renders).
 */
export function computeVideoPlaybackPatch(
  video: LibraryVideoRecord,
  saved: PlaybackHistoryRecord,
  autoMarkWatched: boolean
): Partial<LibraryVideoRecord> | null {
  const patch: Partial<LibraryVideoRecord> = {};
  let changed = false;

  const shouldMarkWatched = saved.completionStatus === 'completed' && autoMarkWatched;
  if (shouldMarkWatched && !video.isWatched) {
    patch.isWatched = true;
    changed = true;
  }

  if (
    saved.duration > 0 &&
    (video.duration <= 0 || Math.abs(video.duration - saved.duration) > PLAYBACK_DURATION_EPSILON_SEC)
  ) {
    patch.duration = saved.duration;
    changed = true;
  }

  const prevLastPlayed = video.lastPlayed || 0;
  const completedNow = saved.completionStatus === 'completed' && prevLastPlayed < saved.lastUpdated;
  if (
    saved.lastUpdated > prevLastPlayed &&
    (prevLastPlayed === 0 ||
      completedNow ||
      saved.lastUpdated - prevLastPlayed >= VIDEO_LAST_PLAYED_EPSILON_MS)
  ) {
    patch.lastPlayed = saved.lastUpdated;
    changed = true;
  }

  return changed ? patch : null;
}

/**
 * Updates a playbackHistory array while preserving referential equality
 * when the incoming record does not meaningfully differ or is stale.
 */
export function upsertPlaybackHistoryRecord(
  history: PlaybackHistoryRecord[],
  saved: PlaybackHistoryRecord
): PlaybackHistoryRecord[] {
  const idx = history.findIndex((h) => h.videoId === saved.videoId);
  if (idx === -1) {
    return [...history, saved];
  }

  const existing = history[idx];
  if (saved.lastUpdated < existing.lastUpdated) {
    return history;
  }

  if (
    existing.playbackPosition === saved.playbackPosition &&
    existing.duration === saved.duration &&
    existing.watchedSeconds === saved.watchedSeconds &&
    existing.completionStatus === saved.completionStatus &&
    existing.lastUpdated === saved.lastUpdated
  ) {
    return history;
  }

  const next = history.slice();
  next[idx] = saved;
  return next;
}

/**
 * Applies a playback save to a videos array, returning the exact same array reference
 * if no video metadata field needs updating.
 */
export function applyPlaybackToVideos(
  videos: LibraryVideoRecord[],
  saved: PlaybackHistoryRecord,
  autoMarkWatched: boolean
): LibraryVideoRecord[] {
  const idx = videos.findIndex((v) => v.id === saved.videoId);
  if (idx === -1) return videos;

  const current = videos[idx];
  const patch = computeVideoPlaybackPatch(current, saved, autoMarkWatched);
  if (!patch) return videos;

  const next = videos.slice();
  next[idx] = { ...current, ...patch };
  return next;
}

export interface PlaybackSaveCoordinatorDeps {
  persist: (record: PlaybackHistoryRecord) => Promise<PlaybackHistoryRecord | null>;
  onCommitted: (record: PlaybackHistoryRecord) => void;
  onError?: (error: unknown, record: PlaybackHistoryRecord) => void;
}

interface PendingEntry {
  record: PlaybackHistoryRecord;
  options?: SavePlaybackOptions;
  seq: number;
  resolvers: Array<(res: PlaybackSaveResult) => void>;
}

/**
 * Serializes playback persistence per video, deduplicates unchanged writes,
 * coalesces rapid updates while a save is in-flight, drops stale async responses,
 * and ensures persistence failures never cause unhandled promise rejections.
 */
export class PlaybackSaveCoordinator {
  private readonly persist: PlaybackSaveCoordinatorDeps['persist'];
  private readonly onCommitted: PlaybackSaveCoordinatorDeps['onCommitted'];
  private readonly onError?: PlaybackSaveCoordinatorDeps['onError'];

  private lastKnownByVideo = new Map<string, PlaybackHistoryRecord>();
  private latestSeqByVideo = new Map<string, number>();
  private inFlightByVideo = new Set<string>();
  private pendingByVideo = new Map<string, PendingEntry>();
  private seqCounter = 0;

  constructor(deps: PlaybackSaveCoordinatorDeps) {
    this.persist = deps.persist;
    this.onCommitted = deps.onCommitted;
    this.onError = deps.onError;
  }

  public seed(records: PlaybackHistoryRecord[]): void {
    this.lastKnownByVideo.clear();
    for (const r of records) {
      this.lastKnownByVideo.set(r.videoId, normalizePlaybackRecord(r));
    }
  }

  public getLastKnown(videoId: string): PlaybackHistoryRecord | undefined {
    return this.lastKnownByVideo.get(videoId);
  }

  public forget(videoId: string): void {
    this.lastKnownByVideo.delete(videoId);
    this.latestSeqByVideo.delete(videoId);
    const pending = this.pendingByVideo.get(videoId);
    if (pending) {
      this.pendingByVideo.delete(videoId);
      for (const resolve of pending.resolvers) {
        resolve({ saved: false, record: null, reason: 'stale' });
      }
    }
  }

  public clear(): void {
    this.lastKnownByVideo.clear();
    this.latestSeqByVideo.clear();
    for (const pending of this.pendingByVideo.values()) {
      for (const resolve of pending.resolvers) {
        resolve({ saved: false, record: null, reason: 'stale' });
      }
    }
    this.pendingByVideo.clear();
  }

  public save(
    rawRecord: PlaybackHistoryRecord,
    options?: SavePlaybackOptions
  ): Promise<PlaybackSaveResult> {
    const record = normalizePlaybackRecord(rawRecord);
    const videoId = record.videoId;
    const pending = this.pendingByVideo.get(videoId);
    const baseline = pending?.record ?? this.lastKnownByVideo.get(videoId);

    if (baseline && record.lastUpdated < baseline.lastUpdated) {
      return Promise.resolve({ saved: false, record: null, reason: 'stale' });
    }

    if (!hasMeaningfulPlaybackChange(baseline, record, options)) {
      return Promise.resolve({ saved: false, record: null, reason: 'unchanged' });
    }

    const seq = ++this.seqCounter;
    this.latestSeqByVideo.set(videoId, seq);

    // If a save is already running for this video, coalesce into a single latest pending save
    if (this.inFlightByVideo.has(videoId)) {
      return new Promise<PlaybackSaveResult>((resolve) => {
        if (pending) {
          // Earlier queued snapshot is superseded by this newer one
          const prevResolvers = pending.resolvers;
          pending.record = record;
          pending.options = {
            ...options,
            force: Boolean(pending.options?.force || options?.force)
          };
          pending.seq = seq;
          pending.resolvers = [...prevResolvers, resolve];
        } else {
          this.pendingByVideo.set(videoId, {
            record,
            options,
            seq,
            resolvers: [resolve]
          });
        }
      });
    }

    return this.execute(videoId, record, seq);
  }

  private async execute(
    videoId: string,
    record: PlaybackHistoryRecord,
    seq: number
  ): Promise<PlaybackSaveResult> {
    this.inFlightByVideo.add(videoId);
    let result: PlaybackSaveResult = { saved: false, record: null, reason: 'error' };

    try {
      const persisted = await this.persist(record);
      const latestSeq = this.latestSeqByVideo.get(videoId);

      // Drop stale response if forget/clear or a newer save happened meanwhile
      if (latestSeq === undefined || seq < latestSeq) {
        result = { saved: false, record: null, reason: 'stale' };
      } else if (persisted) {
        const normalized = normalizePlaybackRecord(persisted);
        const existing = this.lastKnownByVideo.get(videoId);
        if (!existing || normalized.lastUpdated >= existing.lastUpdated) {
          this.lastKnownByVideo.set(videoId, normalized);
          this.onCommitted(normalized);
          result = { saved: true, record: normalized, reason: 'committed' };
        } else {
          result = { saved: false, record: null, reason: 'stale' };
        }
      } else {
        result = { saved: false, record: null, reason: 'unchanged' };
      }
    } catch (err) {
      this.onError?.(err, record);
      result = { saved: false, record: null, reason: 'error' };
    } finally {
      this.inFlightByVideo.delete(videoId);

      const nextPending = this.pendingByVideo.get(videoId);
      if (nextPending) {
        this.pendingByVideo.delete(videoId);
        const followUp = this.execute(videoId, nextPending.record, nextPending.seq);
        followUp.then((res) => {
          for (const resolve of nextPending.resolvers) {
            resolve(res);
          }
        });
      }
    }

    return result;
  }
}
