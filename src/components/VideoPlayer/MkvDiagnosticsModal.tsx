import React, { useState } from 'react';
import {
  Wrench,
  Zap,
  CheckCircle2,
  AlertTriangle,
  FileVideo,
  Volume2,
  Subtitles,
  Layers,
  HelpCircle,
  RefreshCw,
  Cpu,
  Terminal,
  XCircle
} from 'lucide-react';
import { Modal } from '../Common/Modal';
import { PlaylistItem } from '../../types';
import { MkvDiagnosticReport, CODEC_DISPLAY_NAMES } from '../../utils/mkvInspector';
import {
  FfmpegStatus,
  MediaProbeResult,
  PlaybackCompatibilityMode,
  PlaybackPlan
} from '../../shared/types';
import {
  formatAudioCodecLabel,
  formatContainerLabel,
  formatVideoCodecLabel
} from '../../utils/playbackStrategy';
import { formatFileSize } from '../../utils/fileHelpers';

interface MkvDiagnosticsModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentVideo: PlaylistItem | null;
  report: MkvDiagnosticReport | null;
  probeResult?: MediaProbeResult | null;
  playbackPlan?: PlaybackPlan | null;
  ffmpegStatus?: FfmpegStatus | null;
  selectedAudioStreamIndex?: number | null;
  onSelectAudioTrack?: (streamIndex: number) => void;
  compatibilityMode?: PlaybackCompatibilityMode;
  onChangeCompatibilityMode?: (mode: PlaybackCompatibilityMode) => void;
  videoWidth: number;
  videoHeight: number;
  onRemuxToMp4: () => Promise<void>;
  onTranscodeToH264?: () => Promise<void>;
  onCancelProcess?: () => void;
  isRemuxing: boolean;
  remuxProgress: { progress: number; stage: string; speed?: string; fps?: number };
  onShowToast: (text: string) => void;
}

const STRATEGY_BADGES: Record<string, { label: string; className: string }> = {
  direct: {
    label: 'Strategy A: Direct Playback',
    className: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
  },
  remux: {
    label: 'Strategy B: Lossless Remux',
    className: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40'
  },
  transcode: {
    label: 'Strategy C: H.264 Transcode',
    className: 'bg-amber-500/20 text-amber-300 border-amber-500/40'
  },
  'audio-only': {
    label: 'Audio-Only Stream',
    className: 'bg-purple-500/20 text-purple-300 border-purple-500/40'
  },
  error: {
    label: 'Incompatible / Error',
    className: 'bg-red-500/20 text-red-300 border-red-500/40'
  }
};

export const MkvDiagnosticsModal: React.FC<MkvDiagnosticsModalProps> = ({
  isOpen,
  onClose,
  currentVideo,
  report,
  probeResult,
  playbackPlan,
  ffmpegStatus,
  selectedAudioStreamIndex,
  onSelectAudioTrack,
  compatibilityMode = 'auto',
  onChangeCompatibilityMode,
  videoWidth,
  videoHeight,
  onRemuxToMp4,
  onTranscodeToH264,
  onCancelProcess,
  isRemuxing,
  remuxProgress
}) => {
  const [activeTab, setActiveTab] = useState<'diagnosis' | 'stream_details' | 'guide'>('diagnosis');

  const isVideoReady = videoWidth > 0 && videoHeight > 0;
  const probedVideo = probeResult?.videoTracks[0];
  const probedAudio =
    (selectedAudioStreamIndex !== undefined && selectedAudioStreamIndex !== null
      ? probeResult?.audioTracks.find((t) => t.index === selectedAudioStreamIndex)
      : undefined) || probeResult?.audioTracks[0];

  const legacyVideo = report?.videoTracks[0];
  const legacyAudio = report?.audioTracks[0];

  const containerLabel = probeResult
    ? formatContainerLabel(probeResult.container)
    : report?.isMkv
      ? 'MKV (Matroska)'
      : currentVideo?.metadata?.videoType || 'Media Container';

  const videoCodecLabel = probedVideo
    ? formatVideoCodecLabel(probedVideo.videoCodecFamily, probedVideo.codecName)
    : legacyVideo
      ? CODEC_DISPLAY_NAMES[legacyVideo.codecId] || legacyVideo.codecId
      : 'No Video Track';

  const audioCodecLabel = probedAudio
    ? formatAudioCodecLabel(probedAudio.audioCodecFamily, probedAudio.codecName)
    : legacyAudio
      ? CODEC_DISPLAY_NAMES[legacyAudio.codecId] || legacyAudio.codecId
      : 'No Audio Track';

  const totalTracks = probeResult
    ? probeResult.videoTracks.length + probeResult.audioTracks.length + probeResult.subtitleTracks.length
    : report
      ? report.videoTracks.length + report.audioTracks.length + report.subtitleTracks.length
      : 0;

  const badge = playbackPlan ? STRATEGY_BADGES[playbackPlan.strategy] : null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Media Stream & MKV Diagnostics"
      subtitle="Real FFprobe codec inspection, 3-tier playback strategy, and track controls"
      icon={<Wrench className="w-5 h-5 text-cyan-400" />}
      maxWidth="max-w-2xl"
    >
      <div className="space-y-4 text-xs">
        {/* Tabs */}
        <div className="flex items-center gap-2 p-1 rounded-xl bg-black/40 border border-white/5">
          <button
            type="button"
            onClick={() => setActiveTab('diagnosis')}
            className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 cursor-pointer ${
              activeTab === 'diagnosis'
                ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                : 'text-gray-400 hover:text-white'
            }`}
          >
            <Zap className="w-3.5 h-3.5" />
            <span>Strategy & Controls</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('stream_details')}
            className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 cursor-pointer ${
              activeTab === 'stream_details'
                ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                : 'text-gray-400 hover:text-white'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Tracks ({totalTracks})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('guide')}
            className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 cursor-pointer ${
              activeTab === 'guide'
                ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                : 'text-gray-400 hover:text-white'
            }`}
          >
            <HelpCircle className="w-3.5 h-3.5" />
            <span>Engine & FFmpeg</span>
          </button>
        </div>

        {/* TAB 1: STRATEGY & CONTROLS */}
        {activeTab === 'diagnosis' && (
          <div className="space-y-4">
            {/* Active Playback Strategy Card */}
            <div
              className={`p-4 rounded-2xl border ${
                !isVideoReady
                  ? 'bg-amber-500/10 border-amber-500/30'
                  : 'bg-emerald-500/10 border-emerald-500/30'
              } flex items-start gap-3.5`}
            >
              <div
                className={`p-2.5 rounded-xl shrink-0 mt-0.5 ${
                  !isVideoReady
                    ? 'bg-amber-500/20 text-amber-400'
                    : 'bg-emerald-500/20 text-emerald-400'
                }`}
              >
                {!isVideoReady ? (
                  <AlertTriangle className="w-5 h-5" />
                ) : (
                  <CheckCircle2 className="w-5 h-5" />
                )}
              </div>
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="text-sm font-bold text-white">
                    {isVideoReady ? 'Video Output Active' : 'Stream Needs Preparation'}
                  </h4>
                  <span className="px-2 py-0.5 rounded text-[10px] font-mono-time font-bold bg-black/40 text-cyan-300 border border-white/10">
                    {containerLabel}
                  </span>
                  {badge && (
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${badge.className}`}
                    >
                      {badge.label}
                    </span>
                  )}
                </div>
                <p className="text-xs text-gray-300 leading-relaxed">
                  {playbackPlan?.reason ||
                    report?.diagnosisReason ||
                    'Inspection data will appear once a media file is probed.'}
                </p>
                {playbackPlan?.warnings && playbackPlan.warnings.length > 0 && (
                  <ul className="space-y-0.5 text-[11px] text-amber-200/90 pt-1">
                    {playbackPlan.warnings.map((w, idx) => (
                      <li key={idx}>• {w}</li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            {/* Codec Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-3.5 rounded-xl bg-black/40 border border-white/5 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-gray-400 font-medium flex items-center gap-1.5">
                    <FileVideo className="w-4 h-4 text-cyan-400" />
                    Video Track
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                      isVideoReady
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                        : 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                    }`}
                  >
                    {isVideoReady ? `${videoWidth}×${videoHeight}` : 'Inactive'}
                  </span>
                </div>
                <div className="font-mono-time text-xs font-bold text-white truncate">
                  {videoCodecLabel}
                </div>
                <div className="text-[11px] text-gray-400 font-mono-time">
                  {probedVideo?.width
                    ? `${probedVideo.width} × ${probedVideo.height}${probedVideo.fps ? ` • ${probedVideo.fps} fps` : ''}`
                    : legacyVideo?.width
                      ? `${legacyVideo.width} × ${legacyVideo.height}`
                      : 'No video dimensions'}
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-black/40 border border-white/5 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-gray-400 font-medium flex items-center gap-1.5">
                    <Volume2 className="w-4 h-4 text-purple-400" />
                    Audio Track
                  </span>
                  <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-purple-500/20 text-purple-300 border border-purple-500/30">
                    {probeResult?.audioTracks.length || report?.audioTracks.length || 0} Track
                    {(probeResult?.audioTracks.length || report?.audioTracks.length || 0) === 1 ? '' : 's'}
                  </span>
                </div>
                <div className="font-mono-time text-xs font-bold text-white truncate">
                  {audioCodecLabel}
                </div>
                <div className="text-[11px] text-gray-400 font-mono-time">
                  {probedAudio?.sampleRate
                    ? `${(probedAudio.sampleRate / 1000).toFixed(1)} kHz • ${probedAudio.channelLayout || `${probedAudio.channels || 2} ch`}${probedAudio.language ? ` • ${probedAudio.language.toUpperCase()}` : ''}`
                    : 'No audio details'}
                </div>
              </div>
            </div>

            {/* Compatibility Mode Selector */}
            {onChangeCompatibilityMode && (
              <div className="p-3.5 rounded-xl bg-black/40 border border-white/5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-white">Playback Compatibility Mode</div>
                  <div className="text-[11px] text-gray-400">
                    Auto prefers direct playback, then lossless remux, then H.264 transcode.
                  </div>
                </div>
                <select
                  value={compatibilityMode}
                  onChange={(e) =>
                    onChangeCompatibilityMode(e.target.value as PlaybackCompatibilityMode)
                  }
                  className="px-3 py-1.5 rounded-lg bg-[#141720] border border-white/10 text-white text-xs focus:outline-none focus:border-cyan-500 cursor-pointer"
                >
                  <option value="auto">Auto (Recommended)</option>
                  <option value="direct">Force Direct</option>
                  <option value="remux">Force Lossless Remux</option>
                  <option value="transcode">Force H.264 Transcode</option>
                </select>
              </div>
            )}

            {/* Action Panel */}
            <div className="p-4 rounded-2xl bg-[#10141e] border border-white/10 space-y-3">
              {isRemuxing ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs font-mono-time">
                    <span className="text-cyan-300 font-bold flex items-center gap-1.5">
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      {remuxProgress.stage || 'Processing media...'}
                    </span>
                    <div className="flex items-center gap-3">
                      {remuxProgress.speed && (
                        <span className="text-gray-400">{remuxProgress.speed}</span>
                      )}
                      <span className="text-white font-bold">{remuxProgress.progress}%</span>
                    </div>
                  </div>
                  <div className="w-full h-2 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full bg-cyan-400 transition-all duration-150"
                      style={{ width: `${remuxProgress.progress}%` }}
                    />
                  </div>
                  {onCancelProcess && (
                    <button
                      type="button"
                      onClick={onCancelProcess}
                      className="px-3 py-1.5 rounded-lg bg-red-500/20 hover:bg-red-500/30 border border-red-500/40 text-red-200 font-semibold text-xs flex items-center gap-1.5 cursor-pointer"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>Cancel Processing</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void onRemuxToMp4()}
                    className="flex-1 min-w-[180px] py-2.5 px-3 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-black font-bold text-xs tracking-wide transition-colors flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Zap className="w-4 h-4 fill-black" />
                    <span>Remux (Lossless)</span>
                  </button>
                  {onTranscodeToH264 && (
                    <button
                      type="button"
                      onClick={() => void onTranscodeToH264()}
                      className="flex-1 min-w-[180px] py-2.5 px-3 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-white font-bold text-xs tracking-wide transition-colors flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Cpu className="w-4 h-4 text-cyan-400" />
                      <span>Transcode to H.264</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: DETAILED STREAM TRACKS */}
        {activeTab === 'stream_details' && (
          <div className="space-y-3 max-h-[360px] overflow-y-auto pr-1">
            <div className="text-[11px] text-gray-400">
              File: <strong>{currentVideo?.metadata?.filename || 'media.mkv'}</strong> (
              {formatFileSize(probeResult?.fileSize ?? report?.fileSize)})
            </div>

            {/* Video Tracks */}
            <div className="space-y-2">
              <span className="text-[11px] uppercase tracking-wider font-bold text-cyan-400 flex items-center gap-1.5">
                <FileVideo className="w-3.5 h-3.5" />
                Video Tracks ({probeResult?.videoTracks.length ?? report?.videoTracks.length ?? 0})
              </span>
              {probeResult
                ? probeResult.videoTracks.map((vt) => (
                    <div
                      key={vt.index}
                      className="p-3 rounded-xl bg-black/40 border border-white/5 flex items-center justify-between font-mono-time"
                    >
                      <div>
                        <div className="font-bold text-white">
                          Stream #{vt.index}: {formatVideoCodecLabel(vt.videoCodecFamily, vt.codecName)}
                        </div>
                        <div className="text-[11px] text-gray-400 mt-0.5">
                          {vt.width && vt.height ? `${vt.width}×${vt.height}` : 'Unknown res'}
                          {vt.fps ? ` • ${vt.fps} fps` : ''}
                          {vt.pixelFormat ? ` • ${vt.pixelFormat}` : ''}
                        </div>
                      </div>
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-cyan-500/20 text-cyan-300">
                        {vt.codecName.toUpperCase()}
                      </span>
                    </div>
                  ))
                : report?.videoTracks.map((vt, i) => (
                    <div
                      key={i}
                      className="p-3 rounded-xl bg-black/40 border border-white/5 font-mono-time"
                    >
                      <div className="font-bold text-white">
                        Track #{vt.trackNumber}: {CODEC_DISPLAY_NAMES[vt.codecId] || vt.codecId}
                      </div>
                    </div>
                  ))}
            </div>

            {/* Audio Tracks */}
            <div className="space-y-2">
              <span className="text-[11px] uppercase tracking-wider font-bold text-purple-400 flex items-center gap-1.5">
                <Volume2 className="w-3.5 h-3.5" />
                Audio Tracks ({probeResult?.audioTracks.length ?? report?.audioTracks.length ?? 0})
              </span>
              {probeResult
                ? probeResult.audioTracks.map((at) => {
                    const isSelected = selectedAudioStreamIndex === at.index;
                    return (
                      <div
                        key={at.index}
                        className={`p-3 rounded-xl border flex items-center justify-between font-mono-time ${
                          isSelected
                            ? 'bg-purple-500/15 border-purple-500/40'
                            : 'bg-black/40 border-white/5'
                        }`}
                      >
                        <div>
                          <div className="font-bold text-white">
                            Stream #{at.index}: {at.title || formatAudioCodecLabel(at.audioCodecFamily, at.codecName)}
                          </div>
                          <div className="text-[11px] text-gray-400 mt-0.5">
                            {formatAudioCodecLabel(at.audioCodecFamily, at.codecName)} •{' '}
                            {at.channels ? `${at.channels} ch` : 'Stereo'} •{' '}
                            {(at.language || 'und').toUpperCase()}
                            {at.isDefault ? ' • Default' : ''}
                          </div>
                        </div>
                        {onSelectAudioTrack && probeResult.audioTracks.length > 1 ? (
                          <button
                            type="button"
                            onClick={() => onSelectAudioTrack(at.index)}
                            className={`px-2.5 py-1 rounded text-[10px] font-bold cursor-pointer ${
                              isSelected
                                ? 'bg-purple-500 text-black'
                                : 'bg-white/10 hover:bg-white/20 text-white'
                            }`}
                          >
                            {isSelected ? 'Selected' : 'Switch'}
                          </button>
                        ) : (
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-purple-500/20 text-purple-300">
                            {at.codecName.toUpperCase()}
                          </span>
                        )}
                      </div>
                    );
                  })
                : report?.audioTracks.map((at, i) => (
                    <div
                      key={i}
                      className="p-3 rounded-xl bg-black/40 border border-white/5 font-mono-time"
                    >
                      <div className="font-bold text-white">
                        Track #{at.trackNumber}: {CODEC_DISPLAY_NAMES[at.codecId] || at.codecId}
                      </div>
                    </div>
                  ))}
            </div>

            {/* Subtitle Tracks */}
            <div className="space-y-2">
              <span className="text-[11px] uppercase tracking-wider font-bold text-emerald-400 flex items-center gap-1.5">
                <Subtitles className="w-3.5 h-3.5" />
                Embedded Subtitles (
                {probeResult?.subtitleTracks.length ?? report?.subtitleTracks.length ?? 0})
              </span>
              {probeResult
                ? probeResult.subtitleTracks.map((st) => (
                    <div
                      key={st.index}
                      className="p-3 rounded-xl bg-black/40 border border-white/5 flex items-center justify-between font-mono-time"
                    >
                      <div>
                        <div className="font-bold text-white">
                          Stream #{st.index}: {st.title || st.codecName.toUpperCase()}
                        </div>
                        <div className="text-[11px] text-gray-400 mt-0.5">
                          Language: {(st.language || 'und').toUpperCase()} • Format: {st.codecName}
                          {st.isForced ? ' • Forced' : ''}
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          st.isTextSubtitle
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-amber-500/20 text-amber-300'
                        }`}
                      >
                        {st.isTextSubtitle ? 'WebVTT Ready' : 'Bitmap'}
                      </span>
                    </div>
                  ))
                : report?.subtitleTracks.map((st, i) => (
                    <div
                      key={i}
                      className="p-3 rounded-xl bg-black/40 border border-white/5 font-mono-time"
                    >
                      <div className="font-bold text-white">
                        Track #{st.trackNumber}: {st.name || st.codecId}
                      </div>
                    </div>
                  ))}
            </div>
          </div>
        )}

        {/* TAB 3: ENGINE & FFMPEG */}
        {activeTab === 'guide' && (
          <div className="space-y-3 leading-relaxed text-gray-300">
            <div className="p-3.5 rounded-xl bg-black/40 border border-white/5 space-y-2">
              <h4 className="text-xs font-bold text-white flex items-center gap-2">
                <Terminal className="w-4 h-4 text-cyan-400" />
                FFmpeg / FFprobe Status
              </h4>
              {ffmpegStatus?.available ? (
                <div className="space-y-1 text-[11px] font-mono-time">
                  <div className="text-emerald-300 font-bold">
                    Available ({ffmpegStatus.source}) — v{ffmpegStatus.version || 'detected'}
                  </div>
                  <div className="text-gray-400">
                    Software H.264: {ffmpegStatus.hasLibx264 ? 'libx264 ready' : 'unavailable'} •
                    AAC: {ffmpegStatus.hasAac ? 'ready' : 'unavailable'}
                  </div>
                  <div className="text-gray-400">
                    Hardware encoders:{' '}
                    {ffmpegStatus.hardwareEncoders.length > 0
                      ? ffmpegStatus.hardwareEncoders.join(', ')
                      : 'none detected (software fallback)'}
                  </div>
                </div>
              ) : (
                <div className="space-y-1.5 text-[11px]">
                  <div className="text-amber-300 font-semibold">
                    {ffmpegStatus
                      ? 'FFmpeg not detected on this system.'
                      : 'Desktop FFmpeg integration is available in the Electron app.'}
                  </div>
                  <div className="p-2 rounded-lg bg-black/60 font-mono-time text-cyan-300">
                    {ffmpegStatus?.installInstructions ||
                      'Ubuntu/Debian: sudo apt install -y ffmpeg | macOS: brew install ffmpeg | Windows: winget install Gyan.FFmpeg'}
                  </div>
                </div>
              )}
            </div>

            <div className="p-3.5 rounded-xl bg-black/40 border border-white/5 space-y-1.5 text-[11px]">
              <h4 className="text-xs font-bold text-white">3-Tier Playback Strategy</h4>
              <p>
                <strong>Strategy A (Direct):</strong> Native MP4/WebM streams play straight over{' '}
                <code>media://</code> with HTTP 206 byte-range seeking.
              </p>
              <p>
                <strong>Strategy B (Lossless Remux):</strong> Compatible video streams (H.264, VP9,
                VP8, AV1, or HW-supported HEVC) are copied with <code>-c:v copy</code> into MP4/WebM
                with zero quality loss. Incompatible audio (AC-3, E-AC-3, DTS, PCM) is converted
                only to AAC/Opus.
              </p>
              <p>
                <strong>Strategy C (Transcode):</strong> Unsupported video codecs (e.g. H.265/HEVC
                without HW decode, MPEG-2, MPEG-4) transcode to H.264 preferring hardware encoders
                with automatic <code>libx264</code> fallback.
              </p>
            </div>
          </div>
        )}
      </div>

      <div className="pt-4 mt-4 border-t border-white/10 flex items-center justify-between">
        <div className="text-[11px] text-gray-400 font-mono-time truncate max-w-sm">
          {probeResult?.filePath || report?.filename || currentVideo?.metadata?.filename || 'media'}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="px-4 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-white font-semibold text-xs transition-colors cursor-pointer"
        >
          Close Diagnostics
        </button>
      </div>
    </Modal>
  );
};
