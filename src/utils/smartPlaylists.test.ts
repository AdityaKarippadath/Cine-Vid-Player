import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluatePlaybackCompletion,
  evaluateSmartPlaylist,
  extractTitleAndYear,
  formatFileSize,
  getBuiltInSmartPlaylists,
  getPreferredArtwork,
  getResolutionBadge,
  isSafeArtworkUrl,
  mergeVideoRecords,
  parseResolutionString,
  parseSmartPlaylistRules
} from './smartPlaylists';
import { LibraryVideoRecord, PlaybackHistoryRecord } from '../shared/types';

function makeVideo(overrides: Partial<LibraryVideoRecord>): LibraryVideoRecord {
  return {
    id: overrides.id || 'v1',
    filePath: overrides.filePath || '/movies/test.mp4',
    mediaUrl: overrides.mediaUrl || 'media:///movies/test.mp4',
    fileName: overrides.fileName || 'test.mp4',
    title: overrides.title || 'Test Movie',
    containerFormat: overrides.containerFormat || 'MP4',
    duration: overrides.duration ?? 3600,
    width: overrides.width ?? 1920,
    height: overrides.height ?? 1080,
    fileSize: overrides.fileSize ?? 400 * 1024 * 1024,
    artworkPreference: overrides.artworkPreference || 'generated',
    dateAdded: overrides.dateAdded ?? 1_700_000_000_000,
    lastPlayed: overrides.lastPlayed ?? null,
    isFavorite: overrides.isFavorite ?? false,
    isWatched: overrides.isWatched ?? false,
    ...overrides
  };
}

test('getResolutionBadge and parseResolutionString classify dimensions accurately', () => {
  assert.equal(getResolutionBadge(3840, 2160), '4K');
  assert.equal(getResolutionBadge(2560, 1440), '1440p');
  assert.equal(getResolutionBadge(1920, 1080), '1080p');
  assert.equal(getResolutionBadge(1920, 818), '1080p');
  assert.equal(getResolutionBadge(1280, 720), '720p');
  assert.equal(getResolutionBadge(640, 360), 'SD');
  assert.equal(getResolutionBadge(0, 0), null);
  assert.deepEqual(parseResolutionString('1920 × 818'), { width: 1920, height: 818 });
  assert.deepEqual(parseResolutionString('3840x2160'), { width: 3840, height: 2160 });
});

test('extractTitleAndYear cleans release tags and extracts year', () => {
  assert.deepEqual(
    extractTitleAndYear('Blade.Runner.2049.2017.2160p.UHD.BluRay.x265.mkv'),
    { title: 'Blade Runner 2049', year: 2017 }
  );
  assert.deepEqual(
    extractTitleAndYear('Big_Buck_Bunny_1080p.mp4'),
    { title: 'Big Buck Bunny', year: null }
  );
});

test('evaluatePlaybackCompletion prevents accidental seeking to EOF from marking watched', () => {
  // User jumped straight to 95% with only 3s of real playback -> stays in-progress
  const seekJump = evaluatePlaybackCompletion({
    position: 950,
    duration: 1000,
    watchedSeconds: 3,
    thresholdPercent: 90,
    autoMarkWatched: true
  });
  assert.equal(seekJump.completionStatus, 'in-progress');
  assert.equal(seekJump.shouldAutoMarkWatched, false);

  // User genuinely watched >= 60s and reached 92% -> auto-completes
  const realWatch = evaluatePlaybackCompletion({
    position: 920,
    duration: 1000,
    watchedSeconds: 180,
    thresholdPercent: 90,
    autoMarkWatched: true
  });
  assert.equal(realWatch.completionStatus, 'completed');
  assert.equal(realWatch.shouldAutoMarkWatched, true);

  // Respects autoMarkWatched=false
  const disabled = evaluatePlaybackCompletion({
    position: 950,
    duration: 1000,
    watchedSeconds: 300,
    thresholdPercent: 90,
    autoMarkWatched: false
  });
  assert.equal(disabled.completionStatus, 'in-progress');
  assert.equal(disabled.shouldAutoMarkWatched, false);
});

test('all 11 built-in smart playlists evaluate dynamically without duplicating records', () => {
  const now = 1_700_000_500_000;
  const videos: LibraryVideoRecord[] = [
    makeVideo({ id: 'v4k', title: 'Dune 4K', width: 3840, height: 2160, duration: 9000, fileSize: 2 * 1024 ** 3, isWatched: false, isFavorite: true, dateAdded: now - 1000 }),
    makeVideo({ id: 'v1080', title: 'Short Clip', width: 1920, height: 1080, duration: 120, fileSize: 40 * 1024 ** 2, isWatched: false, lastPlayed: now - 500, dateAdded: now - 2000 }),
    makeVideo({ id: 'vDone', title: 'Completed Film', width: 1920, height: 1080, duration: 5400, fileSize: 1.5 * 1024 ** 3, isWatched: true, lastPlayed: now - 200, dateAdded: now - 3000 })
  ];
  const history: PlaybackHistoryRecord[] = [
    { id: 'h1', videoId: 'v1080', playbackPosition: 45, duration: 120, watchedSeconds: 45, completionStatus: 'in-progress', lastUpdated: now - 500 },
    { id: 'h2', videoId: 'vDone', playbackPosition: 5300, duration: 5400, watchedSeconds: 1200, completionStatus: 'completed', lastUpdated: now - 200 }
  ];

  const builtins = getBuiltInSmartPlaylists();
  assert.equal(builtins.length, 11);

  const idsFor = (key: string) => {
    const pl = builtins.find((b) => b.id === `smart-builtin-${key}`)!;
    const rules = parseSmartPlaylistRules(pl.rulesJson)!;
    return evaluateSmartPlaylist(videos, history, rules, now).map((v) => v.id);
  };

  assert.deepEqual(idsFor('4k-videos'), ['v4k']);
  assert.deepEqual(idsFor('1080p-videos'), ['vDone', 'v1080']);
  assert.deepEqual(idsFor('continue-watching'), ['v1080']);
  assert.deepEqual(idsFor('recently-completed'), ['vDone']);
  assert.deepEqual(idsFor('never-watched'), ['v4k']);
  assert.deepEqual(idsFor('favorites'), ['v4k']);
  assert.deepEqual(idsFor('long-videos'), ['v4k', 'vDone']);
  assert.deepEqual(idsFor('short-videos'), ['v1080']);
  assert.deepEqual(idsFor('large-files'), ['v4k', 'vDone']);
});

test('custom smart playlists support ALL and ANY matching plus sorting', () => {
  const videos: LibraryVideoRecord[] = [
    makeVideo({ id: 'a', title: 'Alpha', width: 3840, height: 2160, containerFormat: 'MKV', isWatched: false }),
    makeVideo({ id: 'b', title: 'Beta', width: 3840, height: 2160, containerFormat: 'MP4', isWatched: true }),
    makeVideo({ id: 'c', title: 'Gamma', width: 1920, height: 1080, containerFormat: 'MKV', isWatched: false })
  ];

  const allResult = evaluateSmartPlaylist(videos, [], {
    matchMode: 'all',
    conditions: [
      { id: '1', field: 'resolution', operator: 'equals', value: '4K' },
      { id: '2', field: 'watched', operator: 'equals', value: false }
    ],
    sortBy: 'title',
    sortDirection: 'asc'
  });
  assert.deepEqual(allResult.map((v) => v.id), ['a']);

  const anyResult = evaluateSmartPlaylist(videos, [], {
    matchMode: 'any',
    conditions: [
      { id: '1', field: 'format', operator: 'equals', value: 'MP4' },
      { id: '2', field: 'title', operator: 'contains', value: 'gam' }
    ],
    sortBy: 'title',
    sortDirection: 'desc'
  });
  assert.deepEqual(anyResult.map((v) => v.id), ['c', 'b']);
});

test('mergeVideoRecords deduplicates by filePath and preserves user metadata', () => {
  const existing = [
    makeVideo({
      id: 'orig-1',
      filePath: '/movies/a.mp4',
      title: 'Custom Renamed Title',
      isFavorite: true,
      thumbnailPath: 'media:///cache/a.jpg',
      overview: 'My custom overview'
    })
  ];
  const incoming = [
    makeVideo({
      id: 'dup-1',
      filePath: '/movies/a.mp4',
      title: 'a',
      isFavorite: false,
      fileSize: 999
    }),
    makeVideo({
      id: 'new-2',
      filePath: '/movies/b.mkv',
      title: 'b'
    })
  ];

  const merged = mergeVideoRecords(existing, incoming);
  assert.equal(merged.length, 2);
  const a = merged.find((v) => v.filePath === '/movies/a.mp4')!;
  assert.equal(a.id, 'orig-1');
  assert.equal(a.title, 'Custom Renamed Title');
  assert.equal(a.isFavorite, true);
  assert.equal(a.overview, 'My custom overview');
  assert.equal(a.fileSize, 999);
});

test('artwork safety helpers block unsafe schemes and honor preference', () => {
  assert.equal(isSafeArtworkUrl('https://image.tmdb.org/t/p/w500/abc.jpg'), true);
  assert.equal(isSafeArtworkUrl('media:///cache/thumb.jpg'), true);
  assert.equal(isSafeArtworkUrl('javascript:alert(1)'), false);
  assert.equal(isSafeArtworkUrl('data:text/html,<script>'), false);
  assert.equal(formatFileSize(1536), '1.5 KB');

  const vid = makeVideo({
    thumbnailPath: 'media:///cache/local.jpg',
    posterPath: 'https://image.tmdb.org/t/p/w500/poster.jpg',
    artworkPreference: 'external'
  });
  assert.equal(getPreferredArtwork(vid), 'https://image.tmdb.org/t/p/w500/poster.jpg');
  assert.equal(getPreferredArtwork({ ...vid, artworkPreference: 'generated' }), 'media:///cache/local.jpg');
});
