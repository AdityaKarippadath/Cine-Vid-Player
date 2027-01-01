import test from 'node:test';
import assert from 'node:assert/strict';
import {
  THUMBNAIL_PREVIEW_WIDTH,
  ThumbnailLRUCache,
  buildThumbnailCacheKey,
  calculateHoverTime,
  calculatePreviewPosition,
  formatPreviewTimestamp,
  getThumbnailInterval,
  quantizeTimestamp
} from './thumbnailCache';

test('formatPreviewTimestamp always formats strictly as HH:MM:SS', () => {
  assert.equal(formatPreviewTimestamp(0), '00:00:00');
  assert.equal(formatPreviewTimestamp(9), '00:00:09');
  assert.equal(formatPreviewTimestamp(65), '00:01:05');
  assert.equal(formatPreviewTimestamp(3661), '01:01:01');
  assert.equal(formatPreviewTimestamp(36000), '10:00:00');
  assert.equal(formatPreviewTimestamp(-5), '00:00:00');
  assert.equal(formatPreviewTimestamp(Number.NaN), '00:00:00');
  assert.equal(formatPreviewTimestamp(Number.POSITIVE_INFINITY), '00:00:00');
});

test('getThumbnailInterval selects adaptive intervals between 2s and 5s for normal videos', () => {
  assert.equal(getThumbnailInterval(120), 2);
  assert.equal(getThumbnailInterval(450), 3);
  assert.equal(getThumbnailInterval(1200), 4);
  assert.equal(getThumbnailInterval(5400), 5);
  // Very short videos use finer intervals
  assert.equal(getThumbnailInterval(5), 0.5);
  assert.equal(getThumbnailInterval(8), 0.8);
  assert.equal(getThumbnailInterval(0), 2);
});

test('quantizeTimestamp snaps to nearest bucket and clamps start/end safely', () => {
  assert.equal(quantizeTimestamp(-10, 600, 3), 0);
  assert.equal(quantizeTimestamp(0.4, 600, 3), 0);
  assert.equal(quantizeTimestamp(1.6, 600, 3), 3);
  assert.equal(quantizeTimestamp(4.4, 600, 3), 3);
  assert.equal(quantizeTimestamp(4.6, 600, 3), 6);
  // End boundary stays slightly before EOF
  assert.equal(quantizeTimestamp(600, 600, 3), 599.85);
  assert.equal(quantizeTimestamp(999, 600, 3), 599.85);
  // Very short video
  assert.equal(quantizeTimestamp(0.2, 0.5, 0.5), 0);
  assert.equal(quantizeTimestamp(0.5, 0.5, 0.5), 0.35);
  // Zero duration
  assert.equal(quantizeTimestamp(10, 0, 2), 0);
});

test('calculateHoverTime maps mouseX across timelineWidth to duration accurately', () => {
  assert.equal(calculateHoverTime(0, 1000, 600), 0);
  assert.equal(calculateHoverTime(250, 1000, 600), 150);
  assert.equal(calculateHoverTime(1000, 1000, 600), 600);
  // Out of bounds clamped
  assert.equal(calculateHoverTime(-50, 1000, 600), 0);
  assert.equal(calculateHoverTime(1200, 1000, 600), 600);
  // Degenerate geometry
  assert.equal(calculateHoverTime(50, 0, 600), 0);
  assert.equal(calculateHoverTime(50, 1000, 0), 0);
});

test('calculatePreviewPosition keeps popup clamped inside left and right timeline edges', () => {
  const w = 1000;
  const p = THUMBNAIL_PREVIEW_WIDTH; // 180

  // Middle tracks mouse directly
  const mid = calculatePreviewPosition(500, w, p, 0);
  assert.equal(mid.cardCenterPx, 500);
  assert.equal(mid.cardLeftPx, 410);
  assert.equal(mid.caretOffsetPx, 90);

  // Far left clamps cardLeftPx to 0 and shifts caret left
  const left = calculatePreviewPosition(10, w, p, 0);
  assert.equal(left.cardLeftPx, 0);
  assert.equal(left.cardCenterPx, 90);
  assert.equal(left.caretOffsetPx, 12); // min caret inset

  // Far right clamps cardLeftPx to w - p and shifts caret right
  const right = calculatePreviewPosition(995, w, p, 0);
  assert.equal(right.cardLeftPx, w - p);
  assert.equal(right.cardCenterPx, w - p / 2);
  assert.equal(right.caretOffsetPx, p - 12);

  // Very narrow timeline centers preview gracefully
  const narrow = calculatePreviewPosition(40, 120, p, 0);
  assert.equal(narrow.cardCenterPx, 60);
});

test('ThumbnailLRUCache enforces maxEntries, updates LRU order, and triggers onEvict', () => {
  const evicted: string[] = [];
  const cache = new ThumbnailLRUCache({
    maxEntries: 2,
    maxBytes: 1024 * 1024,
    onEvict: (entry) => evicted.push(entry.url)
  });

  cache.set('vid1', 0, 'blob:0', 100, true);
  cache.set('vid1', 3, 'blob:3', 100, true);
  // Touch timestamp 0 so timestamp 3 becomes least recently used
  assert.equal(cache.get('vid1', 0)?.url, 'blob:0');
  cache.set('vid1', 6, 'blob:6', 100, true);

  assert.equal(cache.size, 2);
  assert.equal(cache.has('vid1', 3), false);
  assert.equal(cache.has('vid1', 0), true);
  assert.equal(cache.has('vid1', 6), true);
  assert.deepEqual(evicted, ['blob:3']);
});

test('ThumbnailLRUCache enforces byte budget and clears per video cleanly', () => {
  const evicted: string[] = [];
  const cache = new ThumbnailLRUCache({
    maxEntries: 50,
    maxBytes: 1500,
    onEvict: (entry) => evicted.push(entry.key)
  });

  cache.set('vidA', 0, 'blob:a0', 600, true);
  cache.set('vidA', 3, 'blob:a3', 600, true);
  cache.set('vidB', 0, 'blob:b0', 600, true);

  // Adding vidB:0 pushed total bytes to 1800 > 1500, evicting vidA:0
  assert.equal(cache.size, 2);
  assert.equal(cache.totalBytes, 1200);
  assert.deepEqual(evicted, [buildThumbnailCacheKey('vidA', 0)]);

  cache.clearVideo('vidA');
  assert.equal(cache.size, 1);
  assert.equal(cache.totalBytes, 600);
  assert.equal(cache.has('vidB', 0), true);
  assert.deepEqual(evicted, [
    buildThumbnailCacheKey('vidA', 0),
    buildThumbnailCacheKey('vidA', 3)
  ]);

  cache.clear();
  assert.equal(cache.size, 0);
  assert.equal(cache.totalBytes, 0);
});

test('ThumbnailLRUCache findNearest returns closest frame within maxDistance', () => {
  const cache = new ThumbnailLRUCache({ maxEntries: 10, maxBytes: 10000 });
  cache.set('vid1', 0, 'blob:0', 100, true);
  cache.set('vid1', 10, 'blob:10', 100, true);
  cache.set('vid2', 5, 'blob:other', 100, true);

  assert.equal(cache.findNearest('vid1', 4, 12)?.url, 'blob:0');
  assert.equal(cache.findNearest('vid1', 7, 12)?.url, 'blob:10');
  assert.equal(cache.findNearest('vid1', 50, 12), null);
});
