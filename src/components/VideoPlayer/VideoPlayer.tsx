import React, { useRef, useState, useEffect, useCallback, useMemo } from 'react';
import {
  AlertTriangle,
  FolderOpen,
  Sparkles,
  Loader2,
  RefreshCw,
  Zap,
  Cpu,
  Wrench,
  XCircle
} from 'lucide-react';
import {
  PlaylistItem,
  PlayerSettings,
  SubtitleSettings,
  SubtitleTrack,
  AspectRatioMode,
  VideoBookmark
} from '../../types';
import { useVideoPlayer } from '../../hooks/useVideoPlayer';
import { useFullscreen } from '../../hooks/useFullscreen';
import { useKeyboardShortcuts } from '../../hooks/useKeyboardShortcuts';
import { TopInfoBar } from '../PlayerControls/TopInfoBar';
import { PlayerControls } from '../PlayerControls/PlayerControls';
import { SubtitleOverlay } from './SubtitleOverlay';
import { GestureOverlay } from './GestureOverlay';
import { PlayerContextMenu } from '../ContextMenu/PlayerContextMenu';
import { ResumePrompt } from '../ResumePrompt/ResumePrompt';
import { ScreenshotNotification, ScreenshotNotificationData } from './ScreenshotNotification';
import { captureVideoScreenshot } from '../../utils/screenshot';
import { extensionStorage } from '../../utils/extensionStorage';
import { AudioVisualizerOverlay } from './AudioVisualizerOverlay';
import { MkvDiagnosticsModal } from './MkvDiagnosticsModal';
import { inspectMkvFile, MkvDiagnosticReport } from '../../utils/mkvInspector';
import { remuxMkvToMp4 } from '../../utils/mkvRemuxer';
import { parseVTT } from '../../utils/vttParser';
import {
  FfmpegStatus,
  LibrarySettings,
  MediaErrorCode,
  MediaProbeResult,
  PlaybackCompatibilityMode,
  PlaybackHistoryRecord,
  PlaybackPlan
} from '../../shared/types';
import { evaluatePlaybackCompletion } from '../../utils/smartPlaylists';
import {
  PLAYBACK_PAUSE_EPSILON_SEC,
  PLAYBACK_SAVE_INTERVAL_MS,
  SavePlaybackOptions,
  hasMeaningfulPlaybackChange
} from '../../utils/playbackTracking';
import {
  detectBrowserCodecCapabilities,
  extractFilePathFromMediaUrl,
  formatMediaErrorMessage,
  selectPlaybackPlan,
  shouldProbeBeforePlayback
} from '../../utils/playbackStrategy';
import {
  cancelMediaProcess,
  extractEmbeddedSubtitle,
  getFfmpegStatus,
  isElectron,
  onMediaProcessProgress,
  prepareMediaPlayback,
  probeMediaFile
} from '../../services/electronService';

interface VideoPlayerProps {
  currentVideo: PlaylistItem | null;
  playlist: PlaylistItem[];
  settings: PlayerSettings;
  subtitleSettings: SubtitleSettings;
  librarySettings?: LibrarySettings;
  savedPlayback?: PlaybackHistoryRecord;
  startAtZero?: boolean;
  bookmarks?: VideoBookmark[];
  onBackToLibrary: () => void;
  onSelectVideo: (video: PlaylistItem) => void;
  onNextVideo: () => void;
  onPrevVideo: () => void;
  onAddLocalFiles: (files: FileList) => void;
  onAddSampleVideos: () => void;
  onSelectSubtitleTrack: (trackId: string | null) => void;
  onAddCustomSubtitleTrack: (track: SubtitleTrack) => void;
  onSetEmbeddedSubtitleTracks?: (videoId: string, tracks: SubtitleTrack[]) => void;
  onUpdateSubtitleSettings: (newSettings: Partial<SubtitleSettings>) => void;
  onUpdatePlayerSettings: (newSettings: Partial<PlayerSettings>) => void;
  onTogglePlaylist: () => void;
  onToggleBookmarks?: () => void;
  onAddBookmark?: (label?: string, color?: string, time?: number) => void;
  onSelectBookmark?: (bookmark: VideoBookmark) => void;
  onToggleSettings: () => void;
  onToggleEqualizer: () => void;
  onToggleShortcuts: () => void;
  onShowToast: (text: string) => void;
  onTimeUpdate?: (currentTime: number, duration: number) => void;
  onSavePlaybackProgress?: (record: PlaybackHistoryRecord, options?: SavePlaybackOptions) => Promise<void> | void;
  onReportVideoMetadata?: (videoId: string, meta: { duration: number; width: number; height: number }) => void;
  onRegisterSeek?: (seekFn: (time: number) => void) => void;
}

interface PipelineError {
  errorCode: MediaErrorCode;
  detail: string;
}

export const VideoPlayer: React.FC<VideoPlayerProps> = ({
  currentVideo,
  playlist,
  settings,
  subtitleSettings,
  librarySettings,
  savedPlayback,
  startAtZero = false,
  bookmarks = [],
  onBackToLibrary,
  onSelectVideo,
  onNextVideo,
  onPrevVideo,
  onAddLocalFiles,
  onAddSampleVideos,
  onSelectSubtitleTrack,
  onAddCustomSubtitleTrack,
  onSetEmbeddedSubtitleTracks,
  onUpdateSubtitleSettings,
  onUpdatePlayerSettings,
  onTogglePlaylist,
  onToggleBookmarks,
  onAddBookmark,
  onSelectBookmark,
  onToggleSettings,
  onToggleEqualizer,
  onToggleShortcuts,
  onShowToast,
  onTimeUpdate,
  onSavePlaybackProgress,
  onReportVideoMetadata,
  onRegisterSeek
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const controlsTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const watchedSecondsRef = useRef<number>(0);
  const lastSampledTimeRef = useRef<number>(0);
  const lastSavedWallTimeRef = useRef<number>(0);
  const activeVideoRef = useRef<PlaylistItem | null>(currentVideo);
  const latestProgressRef = useRef<{ time: number; duration: number }>({ time: 0, duration: 0 });
  const reportedMetaVideoIdRef = useRef<string | null>(null);
  const activeJobIdRef = useRef<string | null>(null);
  const fallbackAttemptedRef = useRef<Set<string>>(new Set());
  const pendingResumeTimeRef = useRef<{ time: number; shouldPlay: boolean } | null>(null);
  const prevIsPlayingRef = useRef<boolean>(false);
  const lastSavedRecordRef = useRef<PlaybackHistoryRecord | null>(null);

  // Keep latest callbacks/settings in refs so lifecycle effects never re-run on parent re-renders
  const onSavePlaybackProgressRef = useRef(onSavePlaybackProgress);
  onSavePlaybackProgressRef.current = onSavePlaybackProgress;
  const onTimeUpdateRef = useRef(onTimeUpdate);
  onTimeUpdateRef.current = onTimeUpdate;
  const onRegisterSeekRef = useRef(onRegisterSeek);
  onRegisterSeekRef.current = onRegisterSeek;
  const onReportVideoMetadataRef = useRef(onReportVideoMetadata);
  onReportVideoMetadataRef.current = onReportVideoMetadata;
  const savedPlaybackRef = useRef(savedPlayback);
  savedPlaybackRef.current = savedPlayback;
  const librarySettingsRef = useRef(librarySettings);
  librarySettingsRef.current = librarySettings;

  const [controlsVisible, setControlsVisible] = useState(true);
  const [contextMenuPos, setContextMenuPos] = useState<{ x: number; y: number } | null>(null);
  const [resumePrompt, setResumePrompt] = useState<{ show: boolean; savedTime: number }>({
    show: false,
    savedTime: 0
  });
  const [screenshotData, setScreenshotData] = useState<ScreenshotNotificationData | null>(null);
  const [isFlashing, setIsFlashing] = useState(false);

  // Media inspection & FFmpeg pipeline state
  const [diagnosticReport, setDiagnosticReport] = useState<MkvDiagnosticReport | null>(null);
  const [ffmpegStatus, setFfmpegStatus] = useState<FfmpegStatus | null>(null);
  const [probeResult, setProbeResult] = useState<MediaProbeResult | null>(null);
  const [playbackPlan, setPlaybackPlan] = useState<PlaybackPlan | null>(null);
  const [selectedAudioStreamIndex, setSelectedAudioStreamIndex] = useState<number | null>(null);
  const [activeSrc, setActiveSrc] = useState<string | undefined>(currentVideo?.url);
  const [isProbing, setIsProbing] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [processProgress, setProcessProgress] = useState<{
    progress: number;
    stage: string;
    speed?: string;
    fps?: number;
  }>({ progress: 0, stage: '' });
  const [pipelineError, setPipelineError] = useState<PipelineError | null>(null);
  const [isDiagnosticsOpen, setIsDiagnosticsOpen] = useState(false);

  const inElectron = isElectron();
  const compatibilityMode: PlaybackCompatibilityMode = settings.playbackCompatibilityMode || 'auto';

  const localFilePath = useMemo(() => {
    if (!currentVideo) return null;
    if (currentVideo.filePath) return currentVideo.filePath;
    if (inElectron) {
      return extractFilePathFromMediaUrl(currentVideo.url, window.electronAPI?.platform);
    }
    return null;
  }, [currentVideo, inElectron]);

  const { isFullscreen, toggleFullscreen } = useFullscreen(containerRef);

  const handleVideoEndRef = useRef<() => void>(() => {});
  const stableOnVideoEnd = useCallback(() => {
    handleVideoEndRef.current();
  }, []);

  const {
    videoRef,
    isPlaying,
    currentTime,
    duration,
    bufferedPercent,
    volume,
    isMuted,
    playbackRate,
    isBuffering,
    aspectRatio,
    setAspectRatio,
    videoWidth,
    videoHeight,
    isAudioOnly,
    error,
    setError,
    mediaErrorCode,
    activeCue,
    togglePlay,
    play,
    seekTo,
    seekRelative,
    updateVolume,
    changePlaybackRate,
    togglePip
  } = useVideoPlayer({
    currentVideo,
    settings,
    subtitleSettings,
    onVideoEnd: stableOnVideoEnd,
    onShowToast
  });

  // Subscribe to FFmpeg progress events from main process
  useEffect(() => {
    if (!inElectron) return;
    return onMediaProcessProgress((evt) => {
      if (activeJobIdRef.current && evt.jobId === activeJobIdRef.current) {
        setProcessProgress({
          progress: evt.percent,
          stage: evt.stage,
          speed: evt.speed,
          fps: evt.fps
        });
      }
    });
  }, [inElectron]);

  // Helper to cancel any active FFmpeg process safely
  const handleCancelProcess = useCallback(() => {
    const jobId = activeJobIdRef.current;
    activeJobIdRef.current = null;
    setIsProcessing(false);
    setProcessProgress({ progress: 0, stage: '' });
    if (inElectron) {
      void cancelMediaProcess(jobId || undefined);
    }
  }, [inElectron]);

  // Helper to extract embedded text subtitles once probed
  const loadEmbeddedSubtitles = useCallback(
    async (videoId: string, filePath: string, probe: MediaProbeResult) => {
      if (!inElectron || !onSetEmbeddedSubtitleTracks) return;
      const textTracks = probe.subtitleTracks.filter((t) => t.isTextSubtitle);
      if (textTracks.length === 0) return;

      const extracted: SubtitleTrack[] = [];
      for (const st of textTracks) {
        try {
          const res = await extractEmbeddedSubtitle(filePath, st.index);
          if (res?.success && res.vttContent) {
            const cues = parseVTT(res.vttContent);
            if (cues.length > 0) {
              const lang = (st.language || 'und').toUpperCase();
              const label =
                st.title ||
                `${lang} (${st.codecName.toUpperCase()}${st.isForced ? ' • Forced' : ''})`;
              extracted.push({
                id: `emb_${videoId}_${st.index}`,
                label,
                language: st.language || 'und',
                srcLang: st.language || 'und',
                isEmbedded: true,
                streamIndex: st.index,
                codecName: st.codecName,
                isForced: st.isForced,
                cues
              });
            }
          }
        } catch {
          // Skip failed embedded subtitle track without breaking playback
        }
      }

      if (extracted.length > 0 && activeVideoRef.current?.id === videoId) {
        onSetEmbeddedSubtitleTracks(videoId, extracted);
      }
    },
    [inElectron, onSetEmbeddedSubtitleTracks]
  );

  // Execute a prepared FFmpeg job (remux or transcode)
  const executePlan = useCallback(
    async (
      videoItem: PlaylistItem,
      filePath: string,
      plan: PlaybackPlan,
      probe: MediaProbeResult,
      options?: { preservePosition?: number; shouldPlay?: boolean }
    ) => {
      if (plan.strategy === 'direct' || plan.strategy === 'audio-only') {
        setPipelineError(null);
        setError(null);
        setActiveSrc(videoItem.url);
        return;
      }

      if (plan.strategy === 'error') {
        setPipelineError({
          errorCode: plan.errorCode || 'process_failed',
          detail: plan.reason
        });
        return;
      }

      if (!inElectron) {
        setPipelineError({
          errorCode: 'ffmpeg_missing',
          detail: 'Open this file in the Cine Media Player desktop app with FFmpeg installed.'
        });
        return;
      }

      // Cancel any previous job
      if (activeJobIdRef.current) {
        void cancelMediaProcess(activeJobIdRef.current);
      }

      const jobId = `job_${videoItem.id}_${Date.now()}`;
      activeJobIdRef.current = jobId;
      setPipelineError(null);
      setError(null);
      setIsProcessing(true);
      setProcessProgress({
        progress: 2,
        stage:
          plan.strategy === 'remux'
            ? 'Preparing lossless stream remux...'
            : 'Preparing H.264 transcode...'
      });

      const result = await prepareMediaPlayback({
        jobId,
        filePath,
        strategy: plan.strategy,
        targetContainer: plan.targetContainer === 'webm' ? 'webm' : 'mp4',
        audioStreamIndex: plan.selectedAudioStreamIndex ?? null,
        copyVideo: plan.copyVideo,
        copyAudio: plan.copyAudio,
        preferHardwareAccel: settings.hardwareAcceleration !== false,
        duration: probe.duration,
        compatibilityMode
      });

      // Ignore stale jobs after switching videos or canceling
      if (activeJobIdRef.current !== jobId) {
        return;
      }

      activeJobIdRef.current = null;
      setIsProcessing(false);

      if (result?.canceled) {
        return;
      }

      if (!result || !result.success || !result.mediaUrl) {
        setPipelineError({
          errorCode: result?.errorCode || 'process_failed',
          detail: result?.error || 'Failed to prepare compatible video stream.'
        });
        return;
      }

      if (options?.preservePosition && options.preservePosition > 0) {
        pendingResumeTimeRef.current = {
          time: options.preservePosition,
          shouldPlay: options.shouldPlay ?? true
        };
      }

      setActiveSrc(result.mediaUrl);
      if (result.cached) {
        onShowToast(
          plan.strategy === 'remux'
            ? 'Playing cached lossless remux'
            : 'Playing cached H.264 stream'
        );
      } else if (plan.strategy === 'remux') {
        onShowToast(
          result.audioMode === 'aac'
            ? 'Lossless video remux ready (audio converted to AAC)'
            : 'Lossless stream remux ready'
        );
      } else {
        onShowToast(`Transcode ready (${result.encoderUsed || 'H.264'})`);
      }

      // Reload video element explicitly when switching to the prepared media:// stream
      const videoEl = videoRef.current;
      if (videoEl) {
        videoEl.src = result.mediaUrl;
        videoEl.load();
        if (options?.shouldPlay ?? settings.autoPlay) {
          videoEl.play().catch(() => {});
        }
      }
    },
    [compatibilityMode, inElectron, onShowToast, setError, settings.autoPlay, settings.hardwareAcceleration, videoRef]
  );

  // Restore playback position after swapping stream source (e.g., audio track switch)
  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    const handleLoaded = () => {
      const pending = pendingResumeTimeRef.current;
      if (pending) {
        pendingResumeTimeRef.current = null;
        try {
          videoEl.currentTime = pending.time;
        } catch {
          // Ignore seek error before ready
        }
        if (pending.shouldPlay) {
          videoEl.play().catch(() => {});
        }
      }
    };
    videoEl.addEventListener('loadedmetadata', handleLoaded);
    return () => {
      videoEl.removeEventListener('loadedmetadata', handleLoaded);
    };
  }, [activeSrc, videoRef]);

  // Main load / probe / strategy effect when video changes
  useEffect(() => {
    if (!currentVideo) {
      handleCancelProcess();
      setDiagnosticReport(null);
      setProbeResult(null);
      setPlaybackPlan(null);
      setPipelineError(null);
      setSelectedAudioStreamIndex(null);
      setActiveSrc(undefined);
      return;
    }

    let cancelled = false;
    fallbackAttemptedRef.current.clear();
    setPipelineError(null);
    setError(null);
    setProbeResult(null);
    setPlaybackPlan(null);
    setSelectedAudioStreamIndex(null);

    const filename = currentVideo.metadata?.filename || currentVideo.title || 'media';
    const needsProbe =
      shouldProbeBeforePlayback(localFilePath || filename, currentVideo.metadata?.videoType) ||
      compatibilityMode !== 'auto';

    // Default to original URL immediately when direct playback is expected
    if (!needsProbe) {
      setActiveSrc(currentVideo.url);
    } else {
      // Avoid loading raw incompatible MKV directly into <video> while probing in Electron
      setActiveSrc(inElectron && localFilePath ? undefined : currentVideo.url);
    }

    // Legacy EBML header inspection only for browser-mode File objects (NEVER fetch().blob()!)
    if (!inElectron && currentVideo.originalFile) {
      inspectMkvFile(currentVideo.originalFile, filename).then((rep) => {
        if (!cancelled) setDiagnosticReport(rep);
      });
    } else {
      setDiagnosticReport(null);
    }

    if (inElectron && localFilePath && needsProbe) {
      setIsProbing(true);
      Promise.all([getFfmpegStatus(), probeMediaFile(localFilePath)])
        .then(async ([ffStatus, probe]) => {
          if (cancelled) return;
          setFfmpegStatus(ffStatus);
          setIsProbing(false);

          if (!probe) {
            setPipelineError({
              errorCode: 'ffprobe_failed',
              detail: 'Could not communicate with FFprobe service.'
            });
            return;
          }

          setProbeResult(probe);
          const defaultAudio = probe.audioTracks.find((t) => t.isDefault) || probe.audioTracks[0];
          setSelectedAudioStreamIndex(defaultAudio?.index ?? null);

          if (probe.success && onReportVideoMetadataRef.current) {
            const v0 = probe.videoTracks[0];
            onReportVideoMetadataRef.current(currentVideo.id, {
              duration: probe.duration,
              width: v0?.width || 0,
              height: v0?.height || 0
            });
          }

          const caps = detectBrowserCodecCapabilities();
          const plan = selectPlaybackPlan(probe, {
            capabilities: caps,
            compatibilityMode,
            selectedAudioStreamIndex: defaultAudio?.index ?? null,
            ffmpegAvailable: Boolean(ffStatus?.available)
          });
          setPlaybackPlan(plan);

          // Extract embedded text subtitles in parallel without blocking playback
          if (probe.success && ffStatus?.available) {
            void loadEmbeddedSubtitles(currentVideo.id, localFilePath, probe);
          }

          if (plan.strategy === 'direct' || plan.strategy === 'audio-only') {
            setActiveSrc(currentVideo.url);
          } else {
            await executePlan(currentVideo, localFilePath, plan, probe, {
              shouldPlay: settings.autoPlay
            });
          }
        })
        .catch(() => {
          if (!cancelled) {
            setIsProbing(false);
            setPipelineError({
              errorCode: 'ffprobe_failed',
              detail: 'Unexpected error inspecting media file.'
            });
          }
        });
    } else if (inElectron) {
      // Refresh FFmpeg status silently so diagnostics modal is accurate
      void getFfmpegStatus().then((st) => {
        if (!cancelled) setFfmpegStatus(st);
      });
    }

    return () => {
      cancelled = true;
      handleCancelProcess();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentVideo?.id, compatibilityMode, inElectron, localFilePath]);

  // Automatic fallback: if a direct MP4/WebM or remuxed video triggers HTML5 decode error (code 3/4),
  // probe and escalate once (direct -> remux -> transcode) in Electron.
  useEffect(() => {
    if (!error || !currentVideo || !inElectron || !localFilePath) return;
    if (mediaErrorCode !== 3 && mediaErrorCode !== 4) return;
    if (isProbing || isProcessing) return;

    const key = `${currentVideo.id}:${playbackPlan?.strategy || 'direct'}`;
    if (fallbackAttemptedRef.current.has(key)) return;
    fallbackAttemptedRef.current.add(key);

    if (compatibilityMode === 'direct') return;

    void (async () => {
      const ffStatus = ffmpegStatus || (await getFfmpegStatus());
      setFfmpegStatus(ffStatus);
      const probe = probeResult || (await probeMediaFile(localFilePath));
      if (!probe || !probe.success) {
        if (probe) {
          setProbeResult(probe);
          setPipelineError({
            errorCode: probe.errorCode || 'corrupted_file',
            detail: probe.error || error
          });
        }
        return;
      }

      setProbeResult(probe);
      if (!ffStatus?.available) {
        setPipelineError({
          errorCode: 'ffmpeg_missing',
          detail: ffStatus?.installInstructions || 'FFmpeg is required to recover playback.'
        });
        return;
      }

      const nextMode: PlaybackCompatibilityMode =
        playbackPlan?.strategy === 'remux' ? 'transcode' : 'auto';
      const forcedMode = nextMode === 'auto' && playbackPlan?.strategy === 'direct' ? 'remux' : nextMode;
      const plan = selectPlaybackPlan(probe, {
        capabilities: detectBrowserCodecCapabilities(),
        compatibilityMode: forcedMode,
        selectedAudioStreamIndex,
        ffmpegAvailable: true
      });
      setPlaybackPlan(plan);
      await executePlan(currentVideo, localFilePath, plan, probe, { shouldPlay: true });
    })();
  }, [
    error,
    mediaErrorCode,
    currentVideo,
    inElectron,
    localFilePath,
    isProbing,
    isProcessing,
    playbackPlan,
    ffmpegStatus,
    probeResult,
    compatibilityMode,
    selectedAudioStreamIndex,
    executePlan
  ]);

  // Manual Remux (Lossless) trigger
  const handleRemuxToMp4 = useCallback(async () => {
    if (!currentVideo) return;

    if (!inElectron || !localFilePath) {
      // Browser-only mode: honest fallback from deprecated stub
      const res = await remuxMkvToMp4(currentVideo.originalFile || new Blob());
      onShowToast(res.error || 'FFmpeg desktop app required for lossless MKV remuxing.');
      return;
    }

    const ffStatus = ffmpegStatus || (await getFfmpegStatus());
    setFfmpegStatus(ffStatus);
    const probe = probeResult || (await probeMediaFile(localFilePath));
    if (!probe || !probe.success) {
      setPipelineError({
        errorCode: probe?.errorCode || 'ffprobe_failed',
        detail: probe?.error || 'Could not inspect file for remuxing.'
      });
      return;
    }
    setProbeResult(probe);

    const plan = selectPlaybackPlan(probe, {
      capabilities: detectBrowserCodecCapabilities(),
      compatibilityMode: 'remux',
      selectedAudioStreamIndex,
      ffmpegAvailable: Boolean(ffStatus?.available)
    });
    setPlaybackPlan(plan);
    await executePlan(currentVideo, localFilePath, plan, probe, {
      preservePosition: videoRef.current?.currentTime || 0,
      shouldPlay: true
    });
  }, [
    currentVideo,
    executePlan,
    ffmpegStatus,
    inElectron,
    localFilePath,
    onShowToast,
    probeResult,
    selectedAudioStreamIndex,
    videoRef
  ]);

  // Manual Transcode to H.264 trigger
  const handleTranscodeToH264 = useCallback(async () => {
    if (!currentVideo || !inElectron || !localFilePath) {
      onShowToast('H.264 transcoding requires the desktop app with FFmpeg installed.');
      return;
    }

    const ffStatus = ffmpegStatus || (await getFfmpegStatus());
    setFfmpegStatus(ffStatus);
    const probe = probeResult || (await probeMediaFile(localFilePath));
    if (!probe || !probe.success) {
      setPipelineError({
        errorCode: probe?.errorCode || 'ffprobe_failed',
        detail: probe?.error || 'Could not inspect file for transcoding.'
      });
      return;
    }
    setProbeResult(probe);

    const plan = selectPlaybackPlan(probe, {
      capabilities: detectBrowserCodecCapabilities(),
      compatibilityMode: 'transcode',
      selectedAudioStreamIndex,
      ffmpegAvailable: Boolean(ffStatus?.available)
    });
    setPlaybackPlan(plan);
    await executePlan(currentVideo, localFilePath, plan, probe, {
      preservePosition: videoRef.current?.currentTime || 0,
      shouldPlay: true
    });
  }, [
    currentVideo,
    executePlan,
    ffmpegStatus,
    inElectron,
    localFilePath,
    onShowToast,
    probeResult,
    selectedAudioStreamIndex,
    videoRef
  ]);

  // Switch audio track while preserving playback position & play state
  const handleSelectAudioTrack = useCallback(
    async (streamIndex: number) => {
      if (!currentVideo || !probeResult || !localFilePath || !inElectron) return;
      if (streamIndex === selectedAudioStreamIndex) return;

      setSelectedAudioStreamIndex(streamIndex);
      const savedTime = videoRef.current?.currentTime || 0;
      const wasPlaying = Boolean(videoRef.current && !videoRef.current.paused);

      // Re-run via lossless remux (or transcode if current strategy was transcode)
      const mode: PlaybackCompatibilityMode =
        playbackPlan?.strategy === 'transcode' ? 'transcode' : 'remux';

      const plan = selectPlaybackPlan(probeResult, {
        capabilities: detectBrowserCodecCapabilities(),
        compatibilityMode: mode,
        selectedAudioStreamIndex: streamIndex,
        ffmpegAvailable: Boolean(ffmpegStatus?.available)
      });
      setPlaybackPlan(plan);

      const track = probeResult.audioTracks.find((t) => t.index === streamIndex);
      onShowToast(
        `Switching audio to ${track?.title || (track?.language || 'track').toUpperCase()}...`
      );

      await executePlan(currentVideo, localFilePath, plan, probeResult, {
        preservePosition: savedTime,
        shouldPlay: wasPlaying
      });
    },
    [
      currentVideo,
      executePlan,
      ffmpegStatus?.available,
      inElectron,
      localFilePath,
      onShowToast,
      playbackPlan?.strategy,
      probeResult,
      selectedAudioStreamIndex,
      videoRef
    ]
  );

  // Flush playback history helper (stable reference — reads latest values from refs)
  const flushPlaybackHistory = useCallback(
    (force = false, positionThresholdSec?: number, overridePosition?: number) => {
      const vid = activeVideoRef.current;
      const saveFn = onSavePlaybackProgressRef.current;
      if (!vid || !saveFn) return;
      const dur = latestProgressRef.current.duration;
      const time = overridePosition !== undefined ? overridePosition : latestProgressRef.current.time;
      if (time < 0.5 && !force) return;

      const libSettings = librarySettingsRef.current;
      const prevSaved =
        lastSavedRecordRef.current?.videoId === vid.id
          ? lastSavedRecordRef.current
          : savedPlaybackRef.current?.videoId === vid.id
            ? savedPlaybackRef.current
            : undefined;
      const evaluation = evaluatePlaybackCompletion({
        position: time,
        duration: dur,
        watchedSeconds: watchedSecondsRef.current,
        thresholdPercent: libSettings?.completionThresholdPercent ?? 90,
        autoMarkWatched: libSettings?.autoMarkWatched ?? true,
        previouslyCompleted: prevSaved?.completionStatus === 'completed'
      });

      const record: PlaybackHistoryRecord = {
        id: `ph_${vid.id}`,
        videoId: vid.id,
        playbackPosition: Math.max(0, time),
        duration: dur > 0 ? dur : prevSaved?.duration || 0,
        watchedSeconds: watchedSecondsRef.current,
        completionStatus: evaluation.completionStatus,
        lastUpdated: Date.now()
      };

      if (
        !hasMeaningfulPlaybackChange(prevSaved, record, {
          force,
          positionThresholdSec
        })
      ) {
        return;
      }

      lastSavedRecordRef.current = record;
      lastSavedWallTimeRef.current = record.lastUpdated;
      Promise.resolve(saveFn(record, { force, positionThresholdSec })).catch(() => {});
    },
    []
  );

  handleVideoEndRef.current = () => {
    const finalDur = latestProgressRef.current.duration || videoRef.current?.duration || 0;
    if (finalDur > 0) {
      latestProgressRef.current = { time: finalDur, duration: finalDur };
      flushPlaybackHistory(true, 0, finalDur);
    } else {
      flushPlaybackHistory(true, 0);
    }
    onNextVideo();
  };

  useEffect(() => {
    // Flush previous video progress before switching refs to the newly selected video
    if (activeVideoRef.current && activeVideoRef.current.id !== currentVideo?.id) {
      flushPlaybackHistory(false, PLAYBACK_PAUSE_EPSILON_SEC);
    }
    activeVideoRef.current = currentVideo;
    const saved =
      savedPlaybackRef.current?.videoId === currentVideo?.id ? savedPlaybackRef.current : undefined;
    watchedSecondsRef.current = saved?.watchedSeconds || 0;
    lastSavedRecordRef.current = saved || null;
    lastSampledTimeRef.current = 0;
    lastSavedWallTimeRef.current = 0;
    latestProgressRef.current = { time: 0, duration: 0 };
    reportedMetaVideoIdRef.current = null;
    prevIsPlayingRef.current = false;
  }, [currentVideo?.id, flushPlaybackHistory]);

  useEffect(() => {
    latestProgressRef.current = { time: currentTime, duration };
    onTimeUpdateRef.current?.(currentTime, duration);

    if (isPlaying) {
      const delta = currentTime - lastSampledTimeRef.current;
      if (delta > 0 && delta <= 2.5) {
        watchedSecondsRef.current += delta;
      }
      if (Date.now() - lastSavedWallTimeRef.current >= PLAYBACK_SAVE_INTERVAL_MS && currentTime >= 1) {
        flushPlaybackHistory(false);
      }
    }
    lastSampledTimeRef.current = currentTime;
  }, [currentTime, duration, isPlaying, flushPlaybackHistory]);

  // Flush only on genuine playing -> paused transitions
  useEffect(() => {
    const wasPlaying = prevIsPlayingRef.current;
    prevIsPlayingRef.current = isPlaying;
    if (wasPlaying && !isPlaying && latestProgressRef.current.time >= 1) {
      flushPlaybackHistory(false, PLAYBACK_PAUSE_EPSILON_SEC);
    }
  }, [isPlaying, flushPlaybackHistory]);

  // Flush on window close and true component unmount only
  useEffect(() => {
    const handleBeforeUnload = () => {
      flushPlaybackHistory(false, PLAYBACK_PAUSE_EPSILON_SEC);
      if (activeJobIdRef.current) {
        void cancelMediaProcess(activeJobIdRef.current);
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      flushPlaybackHistory(false, PLAYBACK_PAUSE_EPSILON_SEC);
    };
  }, [flushPlaybackHistory]);

  useEffect(() => {
    if (
      currentVideo &&
      duration > 0 &&
      reportedMetaVideoIdRef.current !== currentVideo.id &&
      onReportVideoMetadataRef.current
    ) {
      reportedMetaVideoIdRef.current = currentVideo.id;
      onReportVideoMetadataRef.current(currentVideo.id, {
        duration,
        width: videoWidth,
        height: videoHeight
      });
    }
  }, [currentVideo?.id, duration, videoWidth, videoHeight]);

  useEffect(() => {
    onRegisterSeekRef.current?.(seekTo);
  }, [seekTo]);

  const cycleAspectRatio = useCallback(() => {
    const modes: AspectRatioMode[] = ['contain', 'cover', '16:9', '4:3', '21:9', 'fill'];
    const currentIndex = modes.indexOf(aspectRatio);
    const nextMode = modes[(currentIndex + 1) % modes.length];
    setAspectRatio(nextMode);
    onShowToast(`Aspect Ratio: ${nextMode.toUpperCase()}`);
  }, [aspectRatio, setAspectRatio, onShowToast]);

  useEffect(() => {
    if (!currentVideo || !settings.autoResume || startAtZero) {
      setResumePrompt({ show: false, savedTime: 0 });
      return;
    }

    const applySaved = (savedTime: number) => {
      if (savedTime <= 2) {
        setResumePrompt({ show: false, savedTime: 0 });
        return;
      }
      if (librarySettings?.resumeConfirmation === false) {
        seekTo(savedTime);
        setResumePrompt({ show: false, savedTime: 0 });
      } else {
        setResumePrompt({ show: true, savedTime });
      }
    };

    if (
      savedPlayback &&
      savedPlayback.completionStatus === 'in-progress' &&
      savedPlayback.playbackPosition > 2
    ) {
      applySaved(savedPlayback.playbackPosition);
      return;
    }

    extensionStorage.getPlaybackPosition(currentVideo.id).then((saved) => {
      if (saved && saved > 10) {
        applySaved(saved);
      } else {
        setResumePrompt({ show: false, savedTime: 0 });
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentVideo?.id, settings.autoResume, startAtZero, librarySettings?.resumeConfirmation]);

  const showControlsTemporarily = useCallback(() => {
    setControlsVisible(true);
    if (controlsTimeoutRef.current) {
      clearTimeout(controlsTimeoutRef.current);
    }
    controlsTimeoutRef.current = setTimeout(() => {
      if (isPlaying && !contextMenuPos) {
        setControlsVisible(false);
      }
    }, 2800);
  }, [isPlaying, contextMenuPos]);

  const handleMouseMove = () => showControlsTemporarily();
  const handleMouseLeave = () => {
    if (isPlaying) setControlsVisible(false);
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    setContextMenuPos({ x: e.clientX, y: e.clientY });
    setControlsVisible(true);
  };

  const handleQuickAddBookmark = useCallback(() => {
    if (onAddBookmark) {
      onAddBookmark(undefined, undefined, currentTime);
    }
  }, [onAddBookmark, currentTime]);

  const handleTakeScreenshot = useCallback(async () => {
    if (!videoRef.current) return;

    setIsFlashing(true);
    setTimeout(() => setIsFlashing(false), 220);

    const result = await captureVideoScreenshot(
      videoRef.current,
      currentVideo?.title || 'Video',
      currentTime,
      {
        includeSubtitleText: subtitleSettings.enabled && activeCue ? activeCue.text : null
      }
    );

    if (result.success && result.dataUrl) {
      setScreenshotData({
        dataUrl: result.dataUrl,
        filename: result.filename,
        width: result.width,
        height: result.height,
        copiedToClipboard: result.copiedToClipboard
      });
      onShowToast(`Screenshot saved (${result.width}×${result.height})`);
    } else {
      onShowToast(result.error || 'Failed to capture screenshot');
    }
  }, [videoRef, currentVideo?.title, currentTime, subtitleSettings.enabled, activeCue, onShowToast]);

  useKeyboardShortcuts({
    onTogglePlay: togglePlay,
    onSeek: (secs) => seekRelative(secs),
    skipSeconds: settings.skipSeconds,
    onChangeVolume: (delta) => updateVolume(volume + delta),
    onToggleMute: () => updateVolume(volume, !isMuted),
    onToggleFullscreen: toggleFullscreen,
    onTogglePip: togglePip,
    onToggleSubtitles: () =>
      onUpdateSubtitleSettings({ enabled: !subtitleSettings.enabled }),
    onCyclePlaybackSpeed: () => {
      const speeds = [0.5, 0.75, 1.0, 1.25, 1.5, 2.0];
      const nextSpeed = speeds[(speeds.indexOf(playbackRate) + 1) % speeds.length] || 1.0;
      changePlaybackRate(nextSpeed);
    },
    onNextVideo,
    onPrevVideo,
    onCycleAspectRatio: cycleAspectRatio,
    onToggleBoost: () => {
      const next = !settings.audioBoost;
      onUpdatePlayerSettings({ audioBoost: next });
      onShowToast(next ? 'Cine Media Audio Boost ON (200%)' : 'Audio Boost OFF');
    },
    onOpenFilePicker: onBackToLibrary,
    onTogglePlaylist,
    onToggleBookmarks,
    onAddBookmark: handleQuickAddBookmark,
    onTakeScreenshot: handleTakeScreenshot,
    onToggleSettings,
    onToggleHelp: onToggleShortcuts,
    onEscape: () => {
      if (contextMenuPos) setContextMenuPos(null);
    }
  });

  const getVideoStyle = (): React.CSSProperties => {
    switch (aspectRatio) {
      case 'cover':
        return { objectFit: 'cover' };
      case 'fill':
        return { objectFit: 'fill' };
      case '16:9':
        return { objectFit: 'contain', aspectRatio: '16/9' };
      case '4:3':
        return { objectFit: 'contain', aspectRatio: '4/3' };
      case '21:9':
        return { objectFit: 'contain', aspectRatio: '21/9' };
      case 'contain':
      default:
        return { objectFit: 'contain' };
    }
  };

  const currentVideoBookmarks = bookmarks.filter((bm) => currentVideo && bm.videoId === currentVideo.id);
  const formattedPipelineError = pipelineError
    ? formatMediaErrorMessage(
        pipelineError.errorCode,
        pipelineError.detail,
        inElectron ? window.electronAPI?.platform : 'linux'
      )
    : null;
  const hasVisibleError = Boolean(formattedPipelineError || (error && !isProbing && !isProcessing));
  const isMkvFile = Boolean(
    probeResult?.container === 'mkv' ||
      diagnosticReport?.isMkv ||
      currentVideo?.metadata?.filename?.toLowerCase().endsWith('.mkv')
  );

  return (
    <div
      ref={containerRef}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      onContextMenu={handleContextMenu}
      className={`relative w-full h-screen bg-[#050505] overflow-hidden flex items-center justify-center select-none ${
        !controlsVisible && isPlaying ? 'cursor-none' : 'cursor-default'
      }`}
    >
      {/* 1. Main HTML5 Video Surface */}
      <video
        ref={videoRef}
        src={activeSrc}
        style={getVideoStyle()}
        playsInline
        crossOrigin="anonymous"
        preload="auto"
        className="w-full h-full max-h-screen transition-all duration-200"
      />

      {/* Audio Visualizer Overlay */}
      <AudioVisualizerOverlay
        currentVideo={currentVideo}
        isPlaying={isPlaying}
        isAudioOnly={isAudioOnly}
        videoWidth={videoWidth}
        videoHeight={videoHeight}
        diagnosticReport={diagnosticReport}
        probeResult={probeResult}
        suppressOverlay={isProbing || isProcessing || hasVisibleError}
        onOpenDiagnostics={() => setIsDiagnosticsOpen(true)}
        onTriggerFastRemux={handleRemuxToMp4}
        onTriggerTranscode={inElectron ? handleTranscodeToH264 : undefined}
        isRemuxing={isProcessing}
      />

      {isFlashing && (
        <div className="absolute inset-0 z-50 bg-white pointer-events-none transition-opacity duration-200" />
      )}

      <ScreenshotNotification data={screenshotData} onClose={() => setScreenshotData(null)} />

      <SubtitleOverlay
        cue={activeCue}
        settings={subtitleSettings}
        controlsVisible={controlsVisible}
      />

      <GestureOverlay
        isPlaying={isPlaying}
        volume={volume}
        isMuted={isMuted}
        audioBoost={settings.audioBoost}
        onTogglePlay={togglePlay}
        onSeekRelative={seekRelative}
        onVolumeChange={updateVolume}
        onToggleFullscreen={toggleFullscreen}
        onFileDrop={onAddLocalFiles}
        skipSeconds={settings.skipSeconds}
      />

      {/* Probing / Remuxing / Transcoding Progress Overlay */}
      {(isProbing || isProcessing) && (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-black/80 backdrop-blur-sm p-6">
          <div className="w-full max-w-md p-5 rounded-2xl bg-[#0e121a] border border-cyan-500/30 shadow-2xl space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <RefreshCw className="w-5 h-5 text-cyan-400 animate-spin shrink-0" />
                <div className="min-w-0">
                  <div className="text-sm font-bold text-white truncate">
                    {isProbing
                      ? 'Inspecting container & codecs...'
                      : playbackPlan?.strategy === 'transcode'
                        ? 'Transcoding video to H.264'
                        : 'Preparing lossless remux'}
                  </div>
                  <div className="text-[11px] text-gray-400 truncate font-mono-time">
                    {isProbing
                      ? currentVideo?.metadata?.filename || 'Reading stream headers'
                      : processProgress.stage || 'Starting FFmpeg...'}
                  </div>
                </div>
              </div>
              {isProcessing && (
                <span className="text-xs font-mono-time font-bold text-cyan-300 shrink-0">
                  {processProgress.progress}%
                </span>
              )}
            </div>

            {isProcessing && (
              <>
                <div className="w-full h-2 rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full bg-cyan-400 transition-all duration-150"
                    style={{ width: `${Math.max(2, processProgress.progress)}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] font-mono-time text-gray-400">
                  <span>
                    {processProgress.speed ? `Speed ${processProgress.speed}` : 'Preparing...'}
                    {processProgress.fps ? ` • ${processProgress.fps} fps` : ''}
                  </span>
                  <button
                    type="button"
                    onClick={handleCancelProcess}
                    className="px-2.5 py-1 rounded-lg bg-red-500/20 hover:bg-red-500/30 border border-red-500/40 text-red-200 font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    <span>Cancel</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Buffering Indicator */}
      {isBuffering && !isProbing && !isProcessing && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center pointer-events-none bg-black/30 backdrop-blur-xs">
          <div className="p-4 rounded-3xl glass-panel flex flex-col items-center gap-3">
            <Loader2 className="w-10 h-10 text-cyan-400 animate-spin" />
            <span className="text-xs font-mono-time text-cyan-300 font-medium tracking-wide">
              Buffering stream...
            </span>
          </div>
        </div>
      )}

      {/* Actionable Error Screen Recovery State */}
      {hasVisibleError && (
        <div className="absolute inset-0 z-35 flex flex-col items-center justify-center p-6 bg-black/90 text-center">
          <div className="w-16 h-16 rounded-2xl bg-red-500/20 border border-red-500/40 flex items-center justify-center mb-4">
            <AlertTriangle className="w-8 h-8 text-red-400" />
          </div>
          <h3 className="text-xl font-bold text-white mb-1.5">
            {formattedPipelineError?.title || 'Unable to play video'}
          </h3>
          <p className="text-xs text-gray-300 max-w-md mb-2 leading-relaxed">
            {formattedPipelineError?.message || error}
          </p>
          {formattedPipelineError?.suggestion && (
            <div className="max-w-lg mb-6 px-3.5 py-2 rounded-xl bg-white/5 border border-white/10 text-[11px] font-mono-time text-cyan-300">
              {formattedPipelineError.suggestion}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            {inElectron && localFilePath && (
              <>
                <button
                  type="button"
                  onClick={() => void handleRemuxToMp4()}
                  className="px-4 py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-black font-bold text-xs tracking-wide transition-colors flex items-center gap-2 cursor-pointer"
                >
                  <Zap className="w-4 h-4 fill-black" />
                  <span>Remux (Lossless)</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleTranscodeToH264()}
                  className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-white text-xs font-semibold transition-colors flex items-center gap-2 cursor-pointer"
                >
                  <Cpu className="w-4 h-4 text-cyan-400" />
                  <span>Transcode to H.264</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsDiagnosticsOpen(true)}
                  className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-white text-xs font-semibold transition-colors flex items-center gap-2 cursor-pointer"
                >
                  <Wrench className="w-4 h-4 text-cyan-400" />
                  <span>Diagnostics</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onBackToLibrary}
              className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-semibold transition-colors flex items-center gap-2 cursor-pointer"
            >
              <FolderOpen className="w-4 h-4" />
              <span>Library</span>
            </button>
            {!inElectron && (
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setPipelineError(null);
                  onAddSampleVideos();
                }}
                className="px-4 py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-black text-xs font-bold transition-colors flex items-center gap-2 cursor-pointer"
              >
                <Sparkles className="w-4 h-4" />
                <span>Load Sample Movies</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Resume Playback Banner */}
      <ResumePrompt
        show={resumePrompt.show}
        savedTime={resumePrompt.savedTime}
        videoTitle={currentVideo?.title || 'Current Video'}
        onResume={() => {
          seekTo(resumePrompt.savedTime);
          setResumePrompt({ show: false, savedTime: 0 });
          play();
        }}
        onStartOver={() => {
          seekTo(0);
          watchedSecondsRef.current = 0;
          lastSampledTimeRef.current = 0;
          latestProgressRef.current = { time: 0, duration };
          if (currentVideo) {
            extensionStorage.clearPlaybackPosition(currentVideo.id);
            const resetRecord: PlaybackHistoryRecord = {
              id: `ph_${currentVideo.id}`,
              videoId: currentVideo.id,
              playbackPosition: 0,
              duration: duration || savedPlaybackRef.current?.duration || 0,
              watchedSeconds: 0,
              completionStatus: 'unwatched',
              lastUpdated: Date.now()
            };
            lastSavedRecordRef.current = resetRecord;
            lastSavedWallTimeRef.current = resetRecord.lastUpdated;
            Promise.resolve(
              onSavePlaybackProgressRef.current?.(resetRecord, { force: true })
            ).catch(() => {});
          }
          setResumePrompt({ show: false, savedTime: 0 });
          play();
        }}
        onDismiss={() => setResumePrompt({ show: false, savedTime: 0 })}
      />

      {/* Top Header Information Bar */}
      <div
        className={`transition-opacity duration-200 ${
          controlsVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        <TopInfoBar
          currentVideo={currentVideo}
          duration={duration}
          aspectRatio={aspectRatio}
          onBack={onBackToLibrary}
          onTogglePlaylist={onTogglePlaylist}
          onToggleBookmarks={onToggleBookmarks}
          onToggleSettings={onToggleSettings}
          onToggleEqualizer={onToggleEqualizer}
          onCycleAspectRatio={cycleAspectRatio}
          playlistCount={playlist.length}
          bookmarkCount={currentVideoBookmarks.length}
          onTakeScreenshot={handleTakeScreenshot}
          onOpenDiagnostics={() => setIsDiagnosticsOpen(true)}
          isMkv={isMkvFile}
        />
      </div>

      {/* Bottom Playback Controls Bar */}
      <div
        className={`transition-opacity duration-200 ${
          controlsVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        <PlayerControls
          currentVideo={currentVideo}
          isPlaying={isPlaying}
          currentTime={currentTime}
          duration={duration}
          bufferedPercent={bufferedPercent}
          volume={volume}
          isMuted={isMuted}
          playbackRate={playbackRate}
          isFullscreen={isFullscreen}
          isPip={false}
          settings={settings}
          subtitleSettings={subtitleSettings}
          bookmarks={bookmarks}
          activeVideoUrl={activeSrc}
          audioTracks={probeResult?.audioTracks || []}
          selectedAudioStreamIndex={selectedAudioStreamIndex}
          onSelectAudioTrack={(idx) => void handleSelectAudioTrack(idx)}
          onTogglePlay={togglePlay}
          onSeek={seekTo}
          onSeekRelative={seekRelative}
          onVolumeChange={updateVolume}
          onToggleMute={() => updateVolume(volume, !isMuted)}
          onSelectSpeed={changePlaybackRate}
          onToggleFullscreen={toggleFullscreen}
          onTogglePip={togglePip}
          onNextVideo={onNextVideo}
          onPrevVideo={onPrevVideo}
          onSelectSubtitleTrack={onSelectSubtitleTrack}
          onAddCustomSubtitleTrack={onAddCustomSubtitleTrack}
          onUpdateSubtitleSettings={onUpdateSubtitleSettings}
          onUpdatePlayerSettings={onUpdatePlayerSettings}
          onToggleSettings={onToggleSettings}
          onToggleBookmarks={onToggleBookmarks}
          onQuickAddBookmark={handleQuickAddBookmark}
          onTakeScreenshot={handleTakeScreenshot}
          onSelectBookmark={(bm) => {
            seekTo(bm.timestamp);
            onSelectBookmark?.(bm);
          }}
        />
      </div>

      {/* Right-Click Context Menu */}
      <PlayerContextMenu
        position={contextMenuPos}
        isOpen={Boolean(contextMenuPos)}
        onClose={() => setContextMenuPos(null)}
        isPlaying={isPlaying}
        isFullscreen={isFullscreen}
        subtitlesEnabled={subtitleSettings.enabled}
        playbackRate={playbackRate}
        aspectRatio={aspectRatio}
        audioBoostEnabled={settings.audioBoost}
        onTogglePlay={togglePlay}
        onSeekRelative={seekRelative}
        onToggleFullscreen={toggleFullscreen}
        onTogglePip={togglePip}
        onToggleSubtitles={() =>
          onUpdateSubtitleSettings({ enabled: !subtitleSettings.enabled })
        }
        onCycleSpeed={() => {
          const speeds = [0.5, 0.75, 1.0, 1.25, 1.5, 2.0];
          const nextSpeed = speeds[(speeds.indexOf(playbackRate) + 1) % speeds.length] || 1.0;
          changePlaybackRate(nextSpeed);
        }}
        onCycleAspectRatio={cycleAspectRatio}
        onToggleAudioBoost={() => {
          const next = !settings.audioBoost;
          onUpdatePlayerSettings({ audioBoost: next });
          onShowToast(next ? 'Cine Media Audio Boost ON' : 'Audio Boost OFF');
        }}
        onOpenSettings={onToggleSettings}
        onAddBookmark={handleQuickAddBookmark}
        onOpenBookmarks={onToggleBookmarks}
        onTakeScreenshot={handleTakeScreenshot}
        onOpenDiagnostics={() => setIsDiagnosticsOpen(true)}
        isMkv={isMkvFile}
        onShowStats={() => {
          onShowToast(
            `${currentVideo?.metadata?.resolution || `${videoWidth}×${videoHeight}`} • ${
              playbackPlan?.strategy ? playbackPlan.strategy.toUpperCase() : 'DIRECT'
            } • Buffer ${Math.round(bufferedPercent)}%`
          );
        }}
      />

      {/* Stream & MKV Diagnostics Modal */}
      <MkvDiagnosticsModal
        isOpen={isDiagnosticsOpen}
        onClose={() => setIsDiagnosticsOpen(false)}
        currentVideo={currentVideo}
        report={diagnosticReport}
        probeResult={probeResult}
        playbackPlan={playbackPlan}
        ffmpegStatus={ffmpegStatus}
        selectedAudioStreamIndex={selectedAudioStreamIndex}
        onSelectAudioTrack={(idx) => void handleSelectAudioTrack(idx)}
        compatibilityMode={compatibilityMode}
        onChangeCompatibilityMode={(mode) =>
          onUpdatePlayerSettings({ playbackCompatibilityMode: mode })
        }
        videoWidth={videoWidth}
        videoHeight={videoHeight}
        onRemuxToMp4={handleRemuxToMp4}
        onTranscodeToH264={inElectron ? handleTranscodeToH264 : undefined}
        onCancelProcess={handleCancelProcess}
        isRemuxing={isProcessing}
        remuxProgress={processProgress}
        onShowToast={onShowToast}
      />
    </div>
  );
};
