import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extractFilePathFromMediaUrl,
  formatMediaErrorMessage,
  getDefaultBrowserCodecCapabilities,
  isTextSubtitleCodec,
  normalizeAudioCodec,
  normalizeContainerFormat,
  normalizeVideoCodec,
  selectPlaybackPlan,
  shouldProbeBeforePlayback
} from './playbackStrategy';
import { MediaProbeResult } from '../shared/types';

function makeProbe(overrides: Partial<MediaProbeResult>): MediaProbeResult {
  return {
    success: true,
    filePath: '/videos/sample.mkv',
    fileSize: 1024 * 1024 * 10,
    container: 'mkv',
    duration: 120,
    videoTracks: [],
    audioTracks: [],
    subtitleTracks: [],
    ...overrides
  };
}

test('normalizes container formats and video/audio codecs accurately', () => {
  assert.equal(normalizeContainerFormat('matroska,webm', '/a/movie.mkv'), 'mkv');
  assert.equal(normalizeContainerFormat('matroska,webm', '/a/clip.webm'), 'webm');
  assert.equal(normalizeContainerFormat('mov,mp4,m4a,3gp', '/a/movie.mp4'), 'mp4');
  assert.equal(normalizeContainerFormat('mov,mp4,m4a,3gp', '/a/movie.mov'), 'mov');
  assert.equal(normalizeContainerFormat('avi', '/a/movie.avi'), 'avi');
  assert.equal(normalizeContainerFormat('mpegts', '/a/stream.ts'), 'mpeg-ts');

  assert.equal(normalizeVideoCodec('h264'), 'h264');
  assert.equal(normalizeVideoCodec('V_MPEG4/ISO/AVC'), 'h264');
  assert.equal(normalizeVideoCodec('hevc'), 'hevc');
  assert.equal(normalizeVideoCodec('av1'), 'av1');
  assert.equal(normalizeVideoCodec('vp9'), 'vp9');
  assert.equal(normalizeVideoCodec('vp8'), 'vp8');
  assert.equal(normalizeVideoCodec('mpeg4'), 'mpeg4');
  assert.equal(normalizeVideoCodec('mpeg2video'), 'mpeg2');

  assert.equal(normalizeAudioCodec('aac'), 'aac');
  assert.equal(normalizeAudioCodec('mp3'), 'mp3');
  assert.equal(normalizeAudioCodec('opus'), 'opus');
  assert.equal(normalizeAudioCodec('vorbis'), 'vorbis');
  assert.equal(normalizeAudioCodec('ac3'), 'ac3');
  assert.equal(normalizeAudioCodec('eac3'), 'eac3');
  assert.equal(normalizeAudioCodec('dca'), 'dts');
  assert.equal(normalizeAudioCodec('flac'), 'flac');
  assert.equal(normalizeAudioCodec('pcm_s16le'), 'pcm');

  assert.equal(isTextSubtitleCodec('subrip'), true);
  assert.equal(isTextSubtitleCodec('ass'), true);
  assert.equal(isTextSubtitleCodec('ssa'), true);
  assert.equal(isTextSubtitleCodec('webvtt'), true);
  assert.equal(isTextSubtitleCodec('hdmv_pgs_subtitle'), false);
});

test('Strategy A (direct): preserves native MP4 (H.264 + AAC) and WebM (VP9 + Opus)', () => {
  const caps = getDefaultBrowserCodecCapabilities();

  const mp4Plan = selectPlaybackPlan(
    makeProbe({
      filePath: '/videos/movie.mp4',
      container: 'mp4',
      videoTracks: [{ index: 0, type: 'video', codecName: 'h264', videoCodecFamily: 'h264' }],
      audioTracks: [{ index: 1, type: 'audio', codecName: 'aac', audioCodecFamily: 'aac' }]
    }),
    { capabilities: caps }
  );
  assert.equal(mp4Plan.strategy, 'direct');
  assert.equal(mp4Plan.targetContainer, 'original');

  const webmPlan = selectPlaybackPlan(
    makeProbe({
      filePath: '/videos/movie.webm',
      container: 'webm',
      videoTracks: [{ index: 0, type: 'video', codecName: 'vp9', videoCodecFamily: 'vp9' }],
      audioTracks: [{ index: 1, type: 'audio', codecName: 'opus', audioCodecFamily: 'opus' }]
    }),
    { capabilities: caps }
  );
  assert.equal(webmPlan.strategy, 'direct');
});

test('Strategy B (remux): lossless copy for MKV H.264 + AAC and MKV VP9 + Opus', () => {
  const caps = getDefaultBrowserCodecCapabilities();

  const h264AacPlan = selectPlaybackPlan(
    makeProbe({
      videoTracks: [{ index: 0, type: 'video', codecName: 'h264', videoCodecFamily: 'h264' }],
      audioTracks: [{ index: 1, type: 'audio', codecName: 'aac', audioCodecFamily: 'aac' }]
    }),
    { capabilities: caps }
  );
  assert.equal(h264AacPlan.strategy, 'remux');
  assert.equal(h264AacPlan.targetContainer, 'mp4');
  assert.equal(h264AacPlan.copyVideo, true);
  assert.equal(h264AacPlan.copyAudio, true);
  assert.equal(h264AacPlan.transcodeVideoToH264, false);

  const vp9OpusPlan = selectPlaybackPlan(
    makeProbe({
      videoTracks: [{ index: 0, type: 'video', codecName: 'vp9', videoCodecFamily: 'vp9' }],
      audioTracks: [{ index: 1, type: 'audio', codecName: 'opus', audioCodecFamily: 'opus' }]
    }),
    { capabilities: caps }
  );
  assert.equal(vp9OpusPlan.strategy, 'remux');
  assert.equal(vp9OpusPlan.targetContainer, 'webm');
  assert.equal(vp9OpusPlan.copyVideo, true);
  assert.equal(vp9OpusPlan.copyAudio, true);
});

test('Strategy B (remux + audio-only convert): copies H.264/AV1 video while converting DTS/AC3/PCM audio', () => {
  const caps = getDefaultBrowserCodecCapabilities();

  const av1DtsPlan = selectPlaybackPlan(
    makeProbe({
      videoTracks: [{ index: 0, type: 'video', codecName: 'av1', videoCodecFamily: 'av1' }],
      audioTracks: [{ index: 1, type: 'audio', codecName: 'dca', audioCodecFamily: 'dts' }]
    }),
    { capabilities: caps }
  );
  assert.equal(av1DtsPlan.strategy, 'remux');
  assert.equal(av1DtsPlan.copyVideo, true);
  assert.equal(av1DtsPlan.copyAudio, false);
  assert.equal(av1DtsPlan.transcodeAudioToAac, true);
  assert.equal(av1DtsPlan.transcodeVideoToH264, false);
});

test('Strategy C (transcode): H.265/HEVC without HW decode, H.265+DTS, MPEG-2/4 trigger H.264 transcode', () => {
  const caps = getDefaultBrowserCodecCapabilities();

  const hevcAac = selectPlaybackPlan(
    makeProbe({
      videoTracks: [{ index: 0, type: 'video', codecName: 'hevc', videoCodecFamily: 'hevc' }],
      audioTracks: [{ index: 1, type: 'audio', codecName: 'aac', audioCodecFamily: 'aac' }]
    }),
    { capabilities: caps }
  );
  assert.equal(hevcAac.strategy, 'transcode');
  assert.equal(hevcAac.transcodeVideoToH264, true);
  assert.equal(hevcAac.copyAudio, true);

  const hevcDts = selectPlaybackPlan(
    makeProbe({
      videoTracks: [{ index: 0, type: 'video', codecName: 'hevc', videoCodecFamily: 'hevc' }],
      audioTracks: [{ index: 1, type: 'audio', codecName: 'dca', audioCodecFamily: 'dts' }]
    }),
    { capabilities: caps }
  );
  assert.equal(hevcDts.strategy, 'transcode');
  assert.equal(hevcDts.transcodeVideoToH264, true);
  assert.equal(hevcDts.copyAudio, false);
  assert.equal(hevcDts.transcodeAudioToAac, true);

  // If browser reports hardware HEVC support, it upgrades to lossless remux instead of transcode
  const hwCaps = getDefaultBrowserCodecCapabilities();
  hwCaps.video.hevc = true;
  const hevcHw = selectPlaybackPlan(
    makeProbe({
      videoTracks: [{ index: 0, type: 'video', codecName: 'hevc', videoCodecFamily: 'hevc' }],
      audioTracks: [{ index: 1, type: 'audio', codecName: 'aac', audioCodecFamily: 'aac' }]
    }),
    { capabilities: hwCaps }
  );
  assert.equal(hevcHw.strategy, 'remux');
  assert.equal(hevcHw.copyVideo, true);
});

test('handles audio-only, video-only, corrupted files, and missing FFmpeg cleanly', () => {
  const caps = getDefaultBrowserCodecCapabilities();

  const videoOnly = selectPlaybackPlan(
    makeProbe({
      videoTracks: [{ index: 0, type: 'video', codecName: 'h264', videoCodecFamily: 'h264' }],
      audioTracks: []
    }),
    { capabilities: caps }
  );
  assert.equal(videoOnly.strategy, 'remux');
  assert.equal(videoOnly.copyVideo, true);
  assert.equal(videoOnly.selectedAudioStreamIndex, undefined);

  const audioOnlyMkv = selectPlaybackPlan(
    makeProbe({
      videoTracks: [],
      audioTracks: [{ index: 0, type: 'audio', codecName: 'flac', audioCodecFamily: 'flac' }]
    }),
    { capabilities: caps }
  );
  assert.equal(audioOnlyMkv.strategy, 'remux');
  assert.equal(audioOnlyMkv.copyVideo, false);
  assert.equal(audioOnlyMkv.copyAudio, true);

  const corrupted = selectPlaybackPlan(
    makeProbe({ success: false, errorCode: 'corrupted_file', error: 'Invalid EBML header' }),
    { capabilities: caps }
  );
  assert.equal(corrupted.strategy, 'error');
  assert.equal(corrupted.errorCode, 'corrupted_file');

  const noFfmpeg = selectPlaybackPlan(
    makeProbe({
      videoTracks: [{ index: 0, type: 'video', codecName: 'h264', videoCodecFamily: 'h264' }],
      audioTracks: [{ index: 1, type: 'audio', codecName: 'aac', audioCodecFamily: 'aac' }]
    }),
    { capabilities: caps, ffmpegAvailable: false }
  );
  assert.equal(noFfmpeg.strategy, 'error');
  assert.equal(noFfmpeg.errorCode, 'ffmpeg_missing');

  const noStreams = selectPlaybackPlan(makeProbe({ videoTracks: [], audioTracks: [] }), { capabilities: caps });
  assert.equal(noStreams.strategy, 'error');
  assert.equal(noStreams.errorCode, 'no_playable_stream');
});

test('compatibility modes override default selection & helper utilities work', () => {
  const caps = getDefaultBrowserCodecCapabilities();
  const mp4Probe = makeProbe({
    filePath: '/videos/movie.mp4',
    container: 'mp4',
    videoTracks: [{ index: 0, type: 'video', codecName: 'h264', videoCodecFamily: 'h264' }],
    audioTracks: [{ index: 1, type: 'audio', codecName: 'aac', audioCodecFamily: 'aac' }]
  });

  assert.equal(selectPlaybackPlan(mp4Probe, { capabilities: caps, compatibilityMode: 'remux' }).strategy, 'remux');
  assert.equal(selectPlaybackPlan(mp4Probe, { capabilities: caps, compatibilityMode: 'transcode' }).strategy, 'transcode');
  assert.equal(selectPlaybackPlan(mp4Probe, { capabilities: caps, compatibilityMode: 'direct' }).strategy, 'direct');

  assert.equal(extractFilePathFromMediaUrl('media:///home/user/My%20Movie.mkv'), '/home/user/My Movie.mkv');
  assert.equal(extractFilePathFromMediaUrl('media://c/Movies/film.mkv', 'win32'), 'C:/Movies/film.mkv');
  assert.equal(extractFilePathFromMediaUrl('media:///bad/%00file.mkv'), null);
  assert.equal(shouldProbeBeforePlayback('movie.mkv'), true);
  assert.equal(shouldProbeBeforePlayback('movie.mp4'), false);
  assert.match(formatMediaErrorMessage('ffmpeg_missing', undefined, 'linux').suggestion, /apt install/);
});
