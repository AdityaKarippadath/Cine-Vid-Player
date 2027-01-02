import {
  AudioCodecFamily,
  BrowserCodecCapabilities,
  ContainerFormat,
  MediaErrorCode,
  MediaProbeResult,
  MediaTrackInfo,
  PlaybackCompatibilityMode,
  PlaybackPlan,
  VideoCodecFamily
} from '../shared/types';

const CUSTOM_MEDIA_PROTOCOL_PREFIX = /^media:\/{1,3}/i;

/**
 * Safely normalizes an FFprobe format_name or file extension into a ContainerFormat.
 */
export function normalizeContainerFormat(formatName?: string, filePath?: string): ContainerFormat {
  const fmt = (formatName || '').toLowerCase();
  const ext = (filePath || '').split(/[?#]/)[0].split('.').pop()?.toLowerCase() || '';

  if (ext === 'webm' || (fmt.includes('webm') && !fmt.includes('matroska'))) {
    return 'webm';
  }
  if (fmt.includes('matroska') || ext === 'mkv' || ext === 'mk3d' || ext === 'mka') {
    return 'mkv';
  }
  if (fmt.includes('avi') || ext === 'avi') {
    return 'avi';
  }
  if (fmt.includes('mpegts') || ext === 'ts' || ext === 'm2ts' || ext === 'mts') {
    return 'mpeg-ts';
  }
  if (ext === 'mov' || (fmt.includes('mov') && ext !== 'mp4' && ext !== 'm4v')) {
    return 'mov';
  }
  if (fmt.includes('mp4') || fmt.includes('m4a') || ext === 'mp4' || ext === 'm4v') {
    return 'mp4';
  }
  return 'unknown';
}

/**
 * Maps an FFprobe codec_name or MKV CodecID string to a normalized VideoCodecFamily.
 */
export function normalizeVideoCodec(codecName?: string): VideoCodecFamily {
  const c = (codecName || '').toLowerCase();
  if (!c) return 'unknown';
  if (c === 'h264' || c.includes('avc') || c === 'x264') return 'h264';
  if (c === 'hevc' || c === 'h265' || c.includes('x265') || c.includes('mpegh')) return 'hevc';
  if (c === 'av1' || c.includes('av01') || c.includes('libaom') || c.includes('dav1d')) return 'av1';
  if (c === 'vp9' || c.includes('v_vp9')) return 'vp9';
  if (c === 'vp8' || c.includes('v_vp8')) return 'vp8';
  if (c === 'mpeg4' || c === 'msmpeg4v3' || c === 'divx' || c === 'xvid' || c.includes('fourcc')) {
    return 'mpeg4';
  }
  if (c === 'mpeg2video' || c === 'mpeg2' || c === 'mp2v') return 'mpeg2';
  return 'unknown';
}

/**
 * Maps an FFprobe codec_name or MKV CodecID string to a normalized AudioCodecFamily.
 */
export function normalizeAudioCodec(codecName?: string): AudioCodecFamily {
  const c = (codecName || '').toLowerCase();
  if (!c) return 'unknown';
  if (c === 'aac' || c.includes('a_aac') || c.includes('mp4a')) return 'aac';
  if (c === 'mp3' || c.includes('l3') || c === 'mp3float') return 'mp3';
  if (c === 'opus' || c.includes('a_opus')) return 'opus';
  if (c === 'vorbis' || c.includes('a_vorbis')) return 'vorbis';
  if (c === 'eac3' || c === 'e-ac-3' || c.includes('a_eac3')) return 'eac3';
  if (c === 'ac3' || c === 'a52' || c.includes('a_ac3')) return 'ac3';
  if (c === 'dts' || c === 'dca' || c.includes('a_dts')) return 'dts';
  if (c === 'flac' || c.includes('a_flac')) return 'flac';
  if (c.startsWith('pcm_') || c.includes('a_pcm') || c === 'lpcm') return 'pcm';
  return 'unknown';
}

/**
 * Returns true if the subtitle codec is text-based and can be converted to WebVTT via FFmpeg.
 */
export function isTextSubtitleCodec(codecName?: string): boolean {
  const c = (codecName || '').toLowerCase();
  if (!c) return false;
  return [
    'subrip',
    'srt',
    'ass',
    'ssa',
    'webvtt',
    'vtt',
    'mov_text',
    'text',
    's_text/utf8',
    's_text/ass',
    's_text/ssa',
    's_text/webvtt'
  ].some((k) => c === k || c.includes(k));
}

export function isBitmapSubtitleCodec(codecName?: string): boolean {
  const c = (codecName || '').toLowerCase();
  return ['pgs', 'hdmv_pgs_subtitle', 'dvd_subtitle', 'vobsub', 'dvb_subtitle', 'xsub'].some(
    (k) => c.includes(k)
  );
}

export function formatVideoCodecLabel(family: VideoCodecFamily | undefined, rawName?: string): string {
  switch (family) {
    case 'h264': return 'H.264 / AVC';
    case 'hevc': return 'H.265 / HEVC';
    case 'av1': return 'AV1';
    case 'vp9': return 'VP9';
    case 'vp8': return 'VP8';
    case 'mpeg4': return 'MPEG-4 (DivX/XviD)';
    case 'mpeg2': return 'MPEG-2';
    default: return rawName ? rawName.toUpperCase() : 'Unknown Video';
  }
}

export function formatAudioCodecLabel(family: AudioCodecFamily | undefined, rawName?: string): string {
  switch (family) {
    case 'aac': return 'AAC';
    case 'mp3': return 'MP3';
    case 'opus': return 'Opus';
    case 'vorbis': return 'Vorbis';
    case 'ac3': return 'Dolby Digital AC-3';
    case 'eac3': return 'Dolby Digital Plus E-AC-3';
    case 'dts': return 'DTS';
    case 'flac': return 'FLAC';
    case 'pcm': return 'PCM';
    default: return rawName ? rawName.toUpperCase() : 'Unknown Audio';
  }
}

export function formatContainerLabel(container: ContainerFormat): string {
  switch (container) {
    case 'mkv': return 'MKV (Matroska)';
    case 'mp4': return 'MP4';
    case 'webm': return 'WebM';
    case 'mov': return 'MOV (QuickTime)';
    case 'avi': return 'AVI';
    case 'mpeg-ts': return 'MPEG-TS';
    default: return 'Unknown Container';
  }
}

/**
 * Conservative default capabilities representing standard Electron Chromium builds
 * without proprietary codec licenses (no HEVC, AC-3, E-AC-3, DTS, MPEG-2/4, or MKV video demuxing).
 */
export function getDefaultBrowserCodecCapabilities(): BrowserCodecCapabilities {
  return {
    containers: {
      mkv: false,
      mp4: true,
      webm: true,
      mov: false,
      avi: false,
      'mpeg-ts': false
    },
    video: {
      h264: true,
      hevc: false,
      av1: true,
      vp9: true,
      vp8: true,
      mpeg4: false,
      mpeg2: false
    },
    audio: {
      aac: true,
      mp3: true,
      opus: true,
      vorbis: true,
      ac3: false,
      eac3: false,
      dts: false,
      flac: true,
      pcm: false
    }
  };
}

/**
 * Queries actual runtime HTMLVideoElement.canPlayType() capabilities in the browser/Electron renderer.
 */
export function detectBrowserCodecCapabilities(): BrowserCodecCapabilities {
  const fallback = getDefaultBrowserCodecCapabilities();
  if (typeof document === 'undefined') return fallback;

  const video = document.createElement('video');
  const can = (mime: string) => {
    const res = video.canPlayType(mime);
    return res === 'probably' || res === 'maybe';
  };

  return {
    containers: {
      // Electron Chromium reliably refuses H.264/HEVC in MKV even if canPlayType('video/x-matroska') is empty
      mkv: false,
      mp4: can('video/mp4; codecs="avc1.42E01E, mp4a.40.2"'),
      webm: can('video/webm; codecs="vp9, opus"') || can('video/webm; codecs="vp8, vorbis"'),
      mov: video.canPlayType('video/quicktime; codecs="avc1.42E01E, mp4a.40.2"') === 'probably',
      avi: false,
      'mpeg-ts': false
    },
    video: {
      h264: can('video/mp4; codecs="avc1.42E01E"') || can('video/mp4; codecs="avc1.640028"'),
      hevc:
        video.canPlayType('video/mp4; codecs="hvc1.1.6.L93.B0"') === 'probably' ||
        video.canPlayType('video/mp4; codecs="hev1.1.6.L93.B0"') === 'probably',
      av1: can('video/mp4; codecs="av01.0.05M.08"') || can('video/webm; codecs="av01.0.05M.08"'),
      vp9: can('video/webm; codecs="vp9"'),
      vp8: can('video/webm; codecs="vp8"'),
      mpeg4: false,
      mpeg2: false
    },
    audio: {
      aac: can('audio/mp4; codecs="mp4a.40.2"'),
      mp3: can('audio/mpeg'),
      opus: can('audio/webm; codecs="opus"'),
      vorbis: can('audio/webm; codecs="vorbis"'),
      ac3: video.canPlayType('audio/mp4; codecs="ac-3"') === 'probably',
      eac3: video.canPlayType('audio/mp4; codecs="ec-3"') === 'probably',
      dts: false,
      flac: can('audio/flac') || can('audio/mp4; codecs="flac"'),
      pcm: false
    }
  };
}

/**
 * Determines whether a video codec can be copied losslessly into the target container.
 */
function canCopyVideoIntoContainer(video: VideoCodecFamily, container: 'mp4' | 'webm'): boolean {
  if (container === 'mp4') {
    return video === 'h264' || video === 'hevc' || video === 'av1';
  }
  return video === 'vp9' || video === 'vp8' || video === 'av1';
}

/**
 * Determines whether an audio codec can be copied losslessly into the target container.
 */
function canCopyAudioIntoContainer(audio: AudioCodecFamily, container: 'mp4' | 'webm'): boolean {
  if (container === 'mp4') {
    return audio === 'aac' || audio === 'mp3' || audio === 'flac';
  }
  return audio === 'opus' || audio === 'vorbis';
}

/**
 * Pure 3-tier playback strategy planner.
 * Never transcodes video when direct playback or lossless remuxing works.
 */
export function selectPlaybackPlan(
  probe: MediaProbeResult,
  options: {
    capabilities?: BrowserCodecCapabilities;
    compatibilityMode?: PlaybackCompatibilityMode;
    selectedAudioStreamIndex?: number | null;
    ffmpegAvailable?: boolean;
  } = {}
): PlaybackPlan {
  const caps = options.capabilities || getDefaultBrowserCodecCapabilities();
  const mode: PlaybackCompatibilityMode = options.compatibilityMode || 'auto';
  const ffmpegAvailable = options.ffmpegAvailable ?? true;
  const warnings: string[] = [];

  if (!probe.success) {
    return {
      strategy: 'error',
      targetContainer: 'original',
      copyVideo: false,
      copyAudio: false,
      transcodeVideoToH264: false,
      transcodeAudioToAac: false,
      reason: probe.error || 'Failed to inspect media streams.',
      warnings,
      errorCode: probe.errorCode || 'corrupted_file'
    };
  }

  const primaryVideo: MediaTrackInfo | undefined = probe.videoTracks[0];
  const selectedAudio: MediaTrackInfo | undefined =
    options.selectedAudioStreamIndex !== undefined && options.selectedAudioStreamIndex !== null
      ? probe.audioTracks.find((t) => t.index === options.selectedAudioStreamIndex) || probe.audioTracks[0]
      : probe.audioTracks.find((t) => t.isDefault) || probe.audioTracks[0];

  // No playable video or audio streams
  if (!primaryVideo && !selectedAudio) {
    return {
      strategy: 'error',
      targetContainer: 'original',
      copyVideo: false,
      copyAudio: false,
      transcodeVideoToH264: false,
      transcodeAudioToAac: false,
      reason: 'This file does not contain any playable video or audio streams.',
      warnings,
      errorCode: 'no_playable_stream'
    };
  }

  const videoFamily = primaryVideo
    ? primaryVideo.videoCodecFamily || normalizeVideoCodec(primaryVideo.codecName)
    : undefined;
  const audioFamily = selectedAudio
    ? selectedAudio.audioCodecFamily || normalizeAudioCodec(selectedAudio.codecName)
    : undefined;

  const containerSupported =
    probe.container !== 'unknown' ? caps.containers[probe.container] : false;
  const videoSupported = videoFamily ? (videoFamily !== 'unknown' ? caps.video[videoFamily] : false) : true;
  const audioSupported = audioFamily ? (audioFamily !== 'unknown' ? caps.audio[audioFamily] : false) : true;

  // User forced direct mode
  if (mode === 'direct') {
    if (!containerSupported) {
      warnings.push(`Direct mode forced for ${formatContainerLabel(probe.container)}.`);
    }
    return {
      strategy: primaryVideo ? 'direct' : 'audio-only',
      targetContainer: 'original',
      copyVideo: true,
      copyAudio: true,
      transcodeVideoToH264: false,
      transcodeAudioToAac: false,
      reason: 'Playing directly via media:// protocol (Direct Mode selected).',
      warnings,
      selectedAudioStreamIndex: selectedAudio?.index
    };
  }

  // Audio-only file (no video track)
  if (!primaryVideo && selectedAudio) {
    if (audioSupported && (probe.container === 'mp4' || probe.container === 'webm')) {
      return {
        strategy: 'audio-only',
        targetContainer: 'original',
        copyVideo: false,
        copyAudio: true,
        transcodeVideoToH264: false,
        transcodeAudioToAac: false,
        reason: `Audio-only ${formatContainerLabel(probe.container)} (${formatAudioCodecLabel(audioFamily, selectedAudio.codecName)}) can play directly.`,
        warnings,
        selectedAudioStreamIndex: selectedAudio.index
      };
    }

    if (!ffmpegAvailable) {
      return {
        strategy: 'error',
        targetContainer: 'original',
        copyVideo: false,
        copyAudio: false,
        transcodeVideoToH264: false,
        transcodeAudioToAac: false,
        reason: 'FFmpeg is required to play audio-only MKV or unsupported audio codecs.',
        warnings,
        errorCode: 'ffmpeg_missing',
        selectedAudioStreamIndex: selectedAudio.index
      };
    }

    const canCopyAudio = Boolean(audioFamily && audioSupported && canCopyAudioIntoContainer(audioFamily, 'mp4'));
    return {
      strategy: 'remux',
      targetContainer: 'mp4',
      copyVideo: false,
      copyAudio: canCopyAudio,
      transcodeVideoToH264: false,
      transcodeAudioToAac: !canCopyAudio,
      reason: canCopyAudio
        ? `Audio-only file remuxed losslessly into MP4 (${formatAudioCodecLabel(audioFamily, selectedAudio.codecName)}).`
        : `Audio-only file with ${formatAudioCodecLabel(audioFamily, selectedAudio.codecName)} converted to AAC for playback.`,
      warnings: ['No video stream detected — audio visualizer will be displayed.'],
      selectedAudioStreamIndex: selectedAudio.index
    };
  }

  // User forced transcode mode
  if (mode === 'transcode') {
    if (!ffmpegAvailable) {
      return {
        strategy: 'error',
        targetContainer: 'mp4',
        copyVideo: false,
        copyAudio: false,
        transcodeVideoToH264: true,
        transcodeAudioToAac: Boolean(selectedAudio && audioFamily !== 'aac'),
        reason: 'FFmpeg is required for Transcode Mode.',
        warnings,
        errorCode: 'ffmpeg_missing',
        selectedAudioStreamIndex: selectedAudio?.index
      };
    }
    const copyAudio = Boolean(selectedAudio && audioFamily === 'aac');
    return {
      strategy: 'transcode',
      targetContainer: 'mp4',
      copyVideo: false,
      copyAudio,
      transcodeVideoToH264: true,
      transcodeAudioToAac: Boolean(selectedAudio && !copyAudio),
      reason: 'Transcoding video to H.264 / AAC MP4 (Transcode Mode selected).',
      warnings,
      selectedAudioStreamIndex: selectedAudio?.index
    };
  }

  // Auto Strategy A: Direct playback (native container + supported video + supported audio)
  // Also allow direct playback when user explicitly picks non-default audio track? Only if switching via native tracks;
  // otherwise callers pass forceAudioRemux via 'remux' mode.
  if (mode === 'auto' && containerSupported && videoSupported && audioSupported) {
    return {
      strategy: 'direct',
      targetContainer: 'original',
      copyVideo: true,
      copyAudio: true,
      transcodeVideoToH264: false,
      transcodeAudioToAac: false,
      reason: `Direct playback supported (${formatContainerLabel(probe.container)} • ${formatVideoCodecLabel(videoFamily, primaryVideo?.codecName)}${selectedAudio ? ` + ${formatAudioCodecLabel(audioFamily, selectedAudio.codecName)}` : ''}).`,
      warnings,
      selectedAudioStreamIndex: selectedAudio?.index
    };
  }

  // Check if FFmpeg is available for Strategy B / C
  if (!ffmpegAvailable) {
    return {
      strategy: 'error',
      targetContainer: 'mp4',
      copyVideo: false,
      copyAudio: false,
      transcodeVideoToH264: !videoSupported,
      transcodeAudioToAac: Boolean(selectedAudio && !audioSupported),
      reason: `${formatContainerLabel(probe.container)} with ${formatVideoCodecLabel(videoFamily, primaryVideo?.codecName)}${selectedAudio ? ` + ${formatAudioCodecLabel(audioFamily, selectedAudio.codecName)}` : ''} requires FFmpeg for compatible playback.`,
      warnings,
      errorCode: 'ffmpeg_missing',
      selectedAudioStreamIndex: selectedAudio?.index
    };
  }

  // Strategy B: Lossless video remux (with optional audio-only AAC conversion)
  if (mode === 'remux' || (videoSupported && videoFamily)) {
    const preferWebm = videoFamily === 'vp9' || videoFamily === 'vp8';
    const targetContainer: 'mp4' | 'webm' = preferWebm ? 'webm' : 'mp4';

    const videoCanCopy = Boolean(videoFamily && canCopyVideoIntoContainer(videoFamily, targetContainer));
    if (videoCanCopy || mode === 'remux') {
      const audioCanCopy = Boolean(
        !selectedAudio ||
          (audioFamily && audioSupported && canCopyAudioIntoContainer(audioFamily, targetContainer))
      );

      if (mode === 'remux' && !videoSupported) {
        warnings.push(
          `${formatVideoCodecLabel(videoFamily, primaryVideo?.codecName)} may not decode in this browser without transcoding.`
        );
      }

      if (selectedAudio && !audioCanCopy) {
        warnings.push(
          `Audio codec ${formatAudioCodecLabel(audioFamily, selectedAudio.codecName)} is not browser-native; converting audio only to ${targetContainer === 'webm' ? 'Opus' : 'AAC'} while keeping video lossless.`
        );
      }

      return {
        strategy: 'remux',
        targetContainer,
        copyVideo: true,
        copyAudio: audioCanCopy,
        transcodeVideoToH264: false,
        transcodeAudioToAac: Boolean(selectedAudio && !audioCanCopy),
        reason: audioCanCopy
          ? `Lossless remux to ${targetContainer.toUpperCase()} (${formatVideoCodecLabel(videoFamily, primaryVideo?.codecName)} stream copied without quality loss).`
          : `Lossless video remux to ${targetContainer.toUpperCase()} with ${targetContainer === 'webm' ? 'Opus' : 'AAC'} audio conversion (original video preserved).`,
        warnings,
        selectedAudioStreamIndex: selectedAudio?.index
      };
    }
  }

  // Strategy C: Transcode unsupported video codec to H.264 / AAC MP4
  const copyAudioInTranscode = Boolean(
    selectedAudio && audioFamily && audioSupported && canCopyAudioIntoContainer(audioFamily, 'mp4')
  );
  if (selectedAudio && !copyAudioInTranscode) {
    warnings.push(
      `Converting audio from ${formatAudioCodecLabel(audioFamily, selectedAudio.codecName)} to AAC for universal compatibility.`
    );
  }
  warnings.push(
    `${formatVideoCodecLabel(videoFamily, primaryVideo?.codecName)} is not natively decodable in this Chromium runtime; transcoding to H.264.`
  );

  return {
    strategy: 'transcode',
    targetContainer: 'mp4',
    copyVideo: false,
    copyAudio: copyAudioInTranscode,
    transcodeVideoToH264: true,
    transcodeAudioToAac: Boolean(selectedAudio && !copyAudioInTranscode),
    reason: `Transcoding ${formatVideoCodecLabel(videoFamily, primaryVideo?.codecName)} to H.264 ${copyAudioInTranscode ? 'with original audio' : '+ AAC audio'} for smooth playback.`,
    warnings,
    selectedAudioStreamIndex: selectedAudio?.index
  };
}

/**
 * Generates platform-specific FFmpeg installation instructions.
 */
export function getFfmpegInstallInstructions(platform: string = 'linux'): string {
  if (platform === 'darwin') {
    return 'Install FFmpeg with Homebrew: brew install ffmpeg';
  }
  if (platform === 'win32') {
    return 'Install FFmpeg with Winget: winget install Gyan.FFmpeg (or Chocolatey: choco install ffmpeg)';
  }
  return 'Install FFmpeg on Ubuntu/Debian: sudo apt update && sudo apt install -y ffmpeg';
}

/**
 * Maps internal media error codes to clear, user-facing actionable messages.
 */
export function formatMediaErrorMessage(
  errorCode: MediaErrorCode | undefined,
  detail?: string,
  platform?: string
): { title: string; message: string; suggestion: string } {
  switch (errorCode) {
    case 'ffmpeg_missing':
      return {
        title: 'FFmpeg Required for This File',
        message: detail || 'This MKV codec/container combination requires FFmpeg to prepare a compatible stream.',
        suggestion: getFfmpegInstallInstructions(platform)
      };
    case 'corrupted_file':
      return {
        title: 'Corrupted or Unreadable Media File',
        message: detail || 'The container header or stream index could not be parsed.',
        suggestion: 'Try re-downloading the file or repairing it with ffmpeg -i input.mkv -c copy repaired.mkv.'
      };
    case 'no_playable_stream':
      return {
        title: 'No Playable Streams Found',
        message: detail || 'The file contains no valid video or audio tracks.',
        suggestion: 'Verify the file is not empty or metadata-only.'
      };
    case 'access_denied':
      return {
        title: 'File Access Denied',
        message: detail || 'The player does not have permission to read this file.',
        suggestion: 'Check file permissions or move the video to your Videos folder.'
      };
    case 'file_not_found':
      return {
        title: 'Media File Not Found',
        message: detail || 'The video file was moved, renamed, or deleted.',
        suggestion: 'Re-open the file or rescan your library folder.'
      };
    case 'invalid_byte_range':
      return {
        title: 'Stream Byte-Range Error',
        message: detail || 'The media protocol returned an invalid byte range (HTTP 416).',
        suggestion: 'Retry playback or remux the file to rebuild the seek index.'
      };
    case 'unsupported_video_codec':
      return {
        title: 'Unsupported Video Codec',
        message: detail || 'This video codec is not natively supported by Electron Chromium.',
        suggestion: 'Use Transcode to H.264 to play this video smoothly.'
      };
    case 'unsupported_audio_codec':
      return {
        title: 'Unsupported Audio Codec',
        message: detail || 'The audio track codec (e.g., AC-3, E-AC-3, or DTS) is not browser-native.',
        suggestion: 'Use Lossless Video Remux to convert only the audio track to AAC.'
      };
    case 'unsupported_container':
      return {
        title: 'Unsupported Container Format',
        message: detail || 'The container format is not directly demuxable by the video element.',
        suggestion: 'Use Lossless Remux to repackage the streams into MP4/WebM.'
      };
    case 'process_canceled':
      return {
        title: 'Processing Canceled',
        message: 'Media preparation was stopped before completion.',
        suggestion: 'Click Retry to resume preparing playback.'
      };
    case 'ffprobe_failed':
    case 'process_failed':
    default:
      return {
        title: 'Unable to Prepare Video',
        message: detail || 'An unexpected media processing error occurred.',
        suggestion: 'Try switching to Transcode to H.264 or opening Diagnostics for track details.'
      };
  }
}

/**
 * Safely recovers a local filesystem path from a media:// URL in Electron.
 */
export function extractFilePathFromMediaUrl(rawUrl?: string, platform?: string): string | null {
  if (!rawUrl || !CUSTOM_MEDIA_PROTOCOL_PREFIX.test(rawUrl)) return null;
  let stripped = rawUrl.replace(CUSTOM_MEDIA_PROTOCOL_PREFIX, '');
  const qIdx = stripped.indexOf('?');
  if (qIdx !== -1) stripped = stripped.slice(0, qIdx);
  const hIdx = stripped.indexOf('#');
  if (hIdx !== -1) stripped = stripped.slice(0, hIdx);

  let decoded = '';
  try {
    decoded = decodeURIComponent(stripped);
  } catch {
    return null;
  }

  if (decoded.includes('\0')) return null;

  const isWin = platform === 'win32';
  if (isWin && /^[a-zA-Z]:[/\\]/.test(decoded)) {
    return decoded;
  }
  if (isWin && /^[a-zA-Z][/\\]/.test(decoded)) {
    return `${decoded[0].toUpperCase()}:${decoded.slice(1)}`;
  }
  if (!decoded.startsWith('/')) {
    return `/${decoded}`;
  }
  return decoded;
}

/**
 * Checks whether a file path or name uses a container that typically needs probing in Chromium.
 */
export function shouldProbeBeforePlayback(filenameOrPath?: string, videoType?: string): boolean {
  const lower = (filenameOrPath || '').toLowerCase().split(/[?#]/)[0];
  const ext = lower.split('.').pop() || '';
  if (['mkv', 'avi', 'ts', 'm2ts', 'mts', 'mov', 'mpeg', 'mpg', 'wmv', 'flv', 'mk3d'].includes(ext)) {
    return true;
  }
  const type = (videoType || '').toLowerCase();
  if (type.includes('matroska') || type.includes('x-msvideo') || type.includes('mp2t') || type.includes('quicktime')) {
    return true;
  }
  return false;
}
