import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  PlaybackSaveCoordinator,
  applyPlaybackToVideos,
  computeVideoPlaybackPatch,
  hasMeaningfulPlaybackChange,
  upsertPlaybackHistoryRecord
} from './playbackTracking';
import { LibraryVideoRecord, PlaybackHistoryRecord } from '../shared/types';

function makeRecord(overrides: Partial<PlaybackHistoryRecord> = {}): PlaybackHistoryRecord {
  return {
    id: 'ph_v1',
    videoId: 'v1',
    playbackPosition: 10,
    duration: 100,
    watchedSeconds: 10,
    completionStatus: 'in-progress',
    lastUpdated: 10000,
    ...overrides
  };
}

function makeVideo(overrides: Partial<LibraryVideoRecord> = {}): LibraryVideoRecord {
  return {
    id: 'v1',
    filePath: '/movies/v1.mp4',
    mediaUrl: 'media://v1',
    fileName: 'v1.mp4',
    title: 'Test Video',
    year: 2026,
    containerFormat: 'MP4',
    duration: 100,
    width: 1920,
    height: 1080,
    fileSize: 1024,
    thumbnailPath: null,
    posterPath: null,
    backdropPath: null,
    artworkPreference: 'generated',
    dateAdded: 1000,
    lastPlayed: 10000,
    isFavorite: false,
    isWatched: false,
    isSample: false,
    metadataSource: 'local',
    ...overrides
  };
}

describe('hasMeaningfulPlaybackChange', () => {
  it('accepts first save when no previous record exists', () => {
    assert.equal(hasMeaningfulPlaybackChange(undefined, makeRecord()), true);
  });

  it('rejects unchanged playback record', () => {
    const prev = makeRecord({ playbackPosition: 10, lastUpdated: 10000 });
    const next = makeRecord({ playbackPosition: 10.2, lastUpdated: 11000 });
    assert.equal(hasMeaningfulPlaybackChange(prev, next), false);
  });

  it('accepts position delta >= threshold', () => {
    const prev = makeRecord({ playbackPosition: 10 });
    const next = makeRecord({ playbackPosition: 11.2, lastUpdated: 12000 });
    assert.equal(hasMeaningfulPlaybackChange(prev, next), true);
  });

  it('accepts completionStatus change even at same position', () => {
    const prev = makeRecord({ completionStatus: 'in-progress', playbackPosition: 95 });
    const next = makeRecord({ completionStatus: 'completed', playbackPosition: 95, lastUpdated: 12000 });
    assert.equal(hasMeaningfulPlaybackChange(prev, next), true);
  });

  it('rejects stale updates with older lastUpdated even when forced', () => {
    const prev = makeRecord({ playbackPosition: 50, lastUpdated: 20000 });
    const stale = makeRecord({ playbackPosition: 5, lastUpdated: 15000 });
    assert.equal(hasMeaningfulPlaybackChange(prev, stale, { force: true }), false);
  });

  it('accepts smaller position delta when custom pause threshold is passed', () => {
    const prev = makeRecord({ playbackPosition: 10, lastUpdated: 10000 });
    const next = makeRecord({ playbackPosition: 10.6, lastUpdated: 11000 });
    assert.equal(hasMeaningfulPlaybackChange(prev, next, { positionThresholdSec: 0.5 }), true);
  });
});

describe('computeVideoPlaybackPatch & applyPlaybackToVideos', () => {
  it('returns null / exact same array reference when nothing meaningfully changed', () => {
    const video = makeVideo({ lastPlayed: 10000, duration: 100, isWatched: false });
    const videos = [video];
    const saved = makeRecord({ playbackPosition: 12, duration: 100, lastUpdated: 12000 });

    assert.equal(computeVideoPlaybackPatch(video, saved, true), null);
    assert.equal(applyPlaybackToVideos(videos, saved, true), videos);
  });

  it('updates lastPlayed after 5s gap without marking watched prematurely', () => {
    const video = makeVideo({ lastPlayed: 10000, isWatched: false });
    const saved = makeRecord({ playbackPosition: 20, lastUpdated: 16000 });
    const next = applyPlaybackToVideos([video], saved, true);

    assert.equal(next[0].lastPlayed, 16000);
    assert.equal(next[0].isWatched, false);
  });

  it('marks video watched when completed and autoMarkWatched is enabled', () => {
    const video = makeVideo({ isWatched: false, lastPlayed: 10000 });
    const saved = makeRecord({ completionStatus: 'completed', playbackPosition: 95, lastUpdated: 11000 });
    const next = applyPlaybackToVideos([video], saved, true);

    assert.equal(next[0].isWatched, true);
    assert.equal(next[0].lastPlayed, 11000);
  });
});

describe('upsertPlaybackHistoryRecord', () => {
  it('preserves array reference when record values are identical', () => {
    const rec = makeRecord();
    const history = [rec];
    const next = upsertPlaybackHistoryRecord(history, { ...rec });
    assert.equal(next, history);
  });

  it('ignores stale record updates', () => {
    const rec = makeRecord({ playbackPosition: 40, lastUpdated: 20000 });
    const history = [rec];
    const next = upsertPlaybackHistoryRecord(history, makeRecord({ playbackPosition: 10, lastUpdated: 15000 }));
    assert.equal(next, history);
  });
});

describe('PlaybackSaveCoordinator', () => {
  it('deduplicates repeated unchanged saves', async () => {
    const persisted: PlaybackHistoryRecord[] = [];
    const committed: PlaybackHistoryRecord[] = [];
    const coord = new PlaybackSaveCoordinator({
      persist: async (rec) => {
        persisted.push(rec);
        return rec;
      },
      onCommitted: (rec) => committed.push(rec)
    });

    const r1 = await coord.save(makeRecord({ playbackPosition: 10, lastUpdated: 10000 }));
    const r2 = await coord.save(makeRecord({ playbackPosition: 10.2, lastUpdated: 11000 }));
    const r3 = await coord.save(makeRecord({ playbackPosition: 10.4, lastUpdated: 12000 }));

    assert.equal(r1.saved, true);
    assert.equal(r2.saved, false);
    assert.equal(r2.reason, 'unchanged');
    assert.equal(r3.saved, false);
    assert.equal(persisted.length, 1);
    assert.equal(committed.length, 1);
  });

  it('serializes concurrent saves per video and coalesces intermediate updates', async () => {
    let activeWrites = 0;
    let maxConcurrent = 0;
    const savedPositions: number[] = [];
    let releaseFirst!: () => void;

    const coord = new PlaybackSaveCoordinator({
      persist: async (rec) => {
        activeWrites += 1;
        maxConcurrent = Math.max(maxConcurrent, activeWrites);
        savedPositions.push(rec.playbackPosition);
        if (savedPositions.length === 1) {
          await new Promise<void>((res) => {
            releaseFirst = res;
          });
        }
        activeWrites -= 1;
        return rec;
      },
      onCommitted: () => {}
    });

    const p1 = coord.save(makeRecord({ playbackPosition: 10, lastUpdated: 1000 }));
    const p2 = coord.save(makeRecord({ playbackPosition: 20, lastUpdated: 2000 }));
    const p3 = coord.save(makeRecord({ playbackPosition: 30, lastUpdated: 3000 }));

    releaseFirst();
    await Promise.all([p1, p2, p3]);

    assert.equal(maxConcurrent, 1);
    assert.deepEqual(savedPositions, [10, 30]);
  });

  it('contains persistence rejections without unhandled errors', async () => {
    const errors: unknown[] = [];
    const coord = new PlaybackSaveCoordinator({
      persist: async () => {
        throw new Error('disk full');
      },
      onCommitted: () => {},
      onError: (err) => errors.push(err)
    });

    const res = await coord.save(makeRecord({ playbackPosition: 25, lastUpdated: 5000 }));
    assert.equal(res.saved, false);
    assert.equal(res.reason, 'error');
    assert.equal(errors.length, 1);
  });

  it('drops stale in-flight response if forget() was called', async () => {
    let release!: () => void;
    const committed: PlaybackHistoryRecord[] = [];
    const coord = new PlaybackSaveCoordinator({
      persist: async (rec) => {
        await new Promise<void>((res) => {
          release = res;
        });
        return rec;
      },
      onCommitted: (rec) => committed.push(rec)
    });

    const p = coord.save(makeRecord({ playbackPosition: 15, lastUpdated: 5000 }));
    coord.forget('v1');
    release();
    const res = await p;

    assert.equal(res.saved, false);
    assert.equal(res.reason, 'stale');
    assert.equal(committed.length, 0);
  });
});
