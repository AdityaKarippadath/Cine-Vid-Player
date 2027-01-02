import { ChildProcess, execFile, spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import {
  ExtractedSubtitleResult,
  MediaErrorCode,
  MediaPrepareRequest,
  MediaProbeResult,
  MediaProcessProgress,
  MediaProcessResult,
  MediaTrackInfo
} from '../../shared/types';
import {
  isBitmapSubtitleCodec,
  isTextSubtitleCodec,
  normalizeAudioCodec,
  normalizeContainerFormat,
  normalizeVideoCodec
} from '../../utils/playbackStrategy';
import { getMediaProtocolUrl } from '../fileSystem/scanner';
import { logger } from './logger';
import { getFfmpegStatus } from './mediaBinary';

const execFileAsync = promisify(execFile);

const MAX_CACHE_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB LRU cap
const MAX_SUBTITLE_BYTES = 10 * 1024 * 1024; // 10 MB safety limit
const PROBE_TIMEOUT_MS = 15_000;
const SUBTITLE_TIMEOUT_MS = 30_000;

interface ActiveJob {
  process: ChildProcess;
  tempPath?: string;
  canceled: boolean;
}

interface FfprobeStreamJson {
  index: number;
  codec_type?: string;
  codec_name?: string;
  codec_long_name?: string;
  profile?: string;
  width?: number;
  height?: number;
  r_frame_rate?: string;
  avg_frame_rate?: string;
  pix_fmt?: string;
  bit_rate?: string;
  sample_rate?: string;
  channels?: number;
  channel_layout?: string;
  disposition?: {
    default?: number;
    forced?: number;
  };
  tags?: {
    language?: string;
    title?: string;
    BPS?: string;
  };
}

interface FfprobeOutputJson {
  streams?: FfprobeStreamJson[];
  format?: {
    format_name?: string;
    format_long_name?: string;
    duration?: string;
    bit_rate?: string;
    size?: string;
  };
}

function parseFrameRate(raw?: string): number | undefined {
  if (!raw || raw === '0/0') return undefined;
  const parts = raw.split('/');
  if (parts.length === 2) {
    const num = Number(parts[0]);
    const den = Number(parts[1]);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      const fps = num / den;
      return fps > 0 && fps <= 240 ? Math.round(fps * 100) / 100 : undefined;
    }
  }
  const val = Number(raw);
  return Number.isFinite(val) && val > 0 && val <= 240 ? Math.round(val * 100) / 100 : undefined;
}

function validateInputPath(rawPath: string): string {
  if (!rawPath || typeof rawPath !== 'string') {
    throw Object.assign(new Error('Invalid media file path.'), { code: 'EINVAL' });
  }
  if (rawPath.includes('\0')) {
    throw Object.assign(new Error('Media file path contains invalid null byte.'), { code: 'EINVAL' });
  }
  return path.resolve(rawPath);
}

function mapFsError(err: unknown): { errorCode: MediaErrorCode; message: string } {
  const e = err as NodeJS.ErrnoException;
  if (e?.code === 'ENOENT') {
    return { errorCode: 'file_not_found', message: 'The media file could not be found on disk.' };
  }
  if (e?.code === 'EACCES' || e?.code === 'EPERM') {
    return { errorCode: 'access_denied', message: 'Permission denied while reading the media file.' };
  }
  return { errorCode: 'ffprobe_failed', message: e?.message || 'Failed to read media file.' };
}

export class MediaProcessorService {
  private activeJobs = new Map<string, ActiveJob>();
  private cacheDirOverride?: string;

  constructor(cacheDirOverride?: string) {
    this.cacheDirOverride = cacheDirOverride;
  }

  public getCacheDir(): string {
    if (this.cacheDirOverride) return path.resolve(this.cacheDirOverride);
    try {
      // Lazy require so standalone Node tests work outside Electron runtime
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { app } = require('electron') as { app?: { getPath: (name: string) => string } };
      if (app && typeof app.getPath === 'function') {
        return path.resolve(path.join(app.getPath('userData'), 'media-cache'));
      }
    } catch {
      // Standalone Node fallback
    }
    return path.resolve(path.join(os.tmpdir(), 'cine-media-player-cache'));
  }

  private assertInsideCacheDir(targetPath: string): string {
    const cacheDir = this.getCacheDir();
    const resolved = path.resolve(targetPath);
    if (resolved !== cacheDir && !resolved.startsWith(cacheDir + path.sep)) {
      throw new Error('Refusing to access path outside media-cache directory.');
    }
    return resolved;
  }

  private ensureCacheDir(): string {
    const cacheDir = this.getCacheDir();
    fs.mkdirSync(cacheDir, { recursive: true });
    return cacheDir;
  }

  private buildCacheKey(params: {
    filePath: string;
    fileSize: number;
    mtimeMs: number;
    strategy: 'remux' | 'transcode';
    targetContainer: 'mp4' | 'webm';
    audioStreamIndex: number | null;
    copyVideo: boolean;
    copyAudio: boolean;
  }): string {
    const payload = JSON.stringify(params);
    return crypto.createHash('sha256').update(payload).digest('hex').slice(0, 24);
  }

  public async clearCache(): Promise<{ clearedBytes: number; deletedFiles: number }> {
    const cacheDir = this.getCacheDir();
    let clearedBytes = 0;
    let deletedFiles = 0;

    try {
      const entries = await fs.promises.readdir(cacheDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        const fullPath = this.assertInsideCacheDir(path.join(cacheDir, entry.name));
        try {
          const stat = await fs.promises.stat(fullPath);
          await fs.promises.unlink(fullPath);
          clearedBytes += stat.size;
          deletedFiles += 1;
        } catch {
          // Ignore file locked/missing
        }
      }
    } catch {
      // Cache dir doesn't exist yet
    }
    return { clearedBytes, deletedFiles };
  }

  private async evictCacheIfNeeded(keepFilePath?: string): Promise<void> {
    const cacheDir = this.getCacheDir();
    try {
      const entries = await fs.promises.readdir(cacheDir, { withFileTypes: true });
      const files: Array<{ fullPath: string; size: number; mtimeMs: number }> = [];
      let totalSize = 0;

      for (const entry of entries) {
        if (!entry.isFile()) continue;
        const fullPath = this.assertInsideCacheDir(path.join(cacheDir, entry.name));
        // Clean up stale leftover .tmp files older than 1 hour
        const stat = await fs.promises.stat(fullPath);
        if (entry.name.includes('.tmp.') && Date.now() - stat.mtimeMs > 60 * 60 * 1000) {
          await fs.promises.unlink(fullPath).catch(() => {});
          continue;
        }
        files.push({ fullPath, size: stat.size, mtimeMs: stat.mtimeMs });
        totalSize += stat.size;
      }

      if (totalSize <= MAX_CACHE_BYTES) return;

      files.sort((a, b) => a.mtimeMs - b.mtimeMs);
      for (const file of files) {
        if (totalSize <= MAX_CACHE_BYTES * 0.8) break;
        if (keepFilePath && path.resolve(file.fullPath) === path.resolve(keepFilePath)) continue;
        if (file.fullPath.includes('.tmp.')) continue;
        await fs.promises.unlink(file.fullPath).catch(() => {});
        totalSize -= file.size;
      }
    } catch {
      // Best-effort cache cleanup
    }
  }

  /**
   * Probes container format, video/audio/subtitle tracks, duration, resolution, and fps using FFprobe.
   */
  public async probeFile(rawPath: string): Promise<MediaProbeResult> {
    let filePath: string;
    let stats: fs.Stats;

    try {
      filePath = validateInputPath(rawPath);
      stats = await fs.promises.stat(filePath);
      if (!stats.isFile()) {
        return {
          success: false,
          filePath,
          fileSize: 0,
          container: normalizeContainerFormat(undefined, filePath),
          duration: 0,
          videoTracks: [],
          audioTracks: [],
          subtitleTracks: [],
          errorCode: 'file_not_found',
          error: 'Selected path is not a regular file.'
        };
      }
    } catch (err) {
      const mapped = mapFsError(err);
      return {
        success: false,
        filePath: rawPath,
        fileSize: 0,
        container: normalizeContainerFormat(undefined, rawPath),
        duration: 0,
        videoTracks: [],
        audioTracks: [],
        subtitleTracks: [],
        errorCode: mapped.errorCode,
        error: mapped.message
      };
    }

    if (stats.size === 0) {
      return {
        success: false,
        filePath,
        fileSize: 0,
        container: normalizeContainerFormat(undefined, filePath),
        duration: 0,
        videoTracks: [],
        audioTracks: [],
        subtitleTracks: [],
        errorCode: 'corrupted_file',
        error: 'This media file is empty (0 bytes).'
      };
    }

    const status = await getFfmpegStatus();
    if (!status.available || !status.ffprobePath) {
      return {
        success: false,
        filePath,
        fileSize: stats.size,
        container: normalizeContainerFormat(undefined, filePath),
        duration: 0,
        videoTracks: [],
        audioTracks: [],
        subtitleTracks: [],
        errorCode: 'ffmpeg_missing',
        error: status.installInstructions
      };
    }

    try {
      const { stdout } = await execFileAsync(
        status.ffprobePath,
        [
          '-v',
          'error',
          '-print_format',
          'json',
          '-show_format',
          '-show_streams',
          filePath
        ],
        {
          timeout: PROBE_TIMEOUT_MS,
          maxBuffer: 8 * 1024 * 1024,
          windowsHide: true
        }
      );

      const parsed = JSON.parse(stdout) as FfprobeOutputJson;
      const streams = parsed.streams || [];
      const format = parsed.format || {};

      const videoTracks: MediaTrackInfo[] = [];
      const audioTracks: MediaTrackInfo[] = [];
      const subtitleTracks: MediaTrackInfo[] = [];

      for (const s of streams) {
        const lang = s.tags?.language?.toLowerCase();
        const title = s.tags?.title;
        const isDefault = s.disposition?.default === 1;
        const isForced = s.disposition?.forced === 1;

        if (s.codec_type === 'video') {
          const codecName = s.codec_name || 'unknown';
          videoTracks.push({
            index: s.index,
            type: 'video',
            codecName,
            codecLongName: s.codec_long_name,
            profile: s.profile,
            language: lang,
            title,
            isDefault,
            isForced,
            width: s.width,
            height: s.height,
            fps: parseFrameRate(s.avg_frame_rate) || parseFrameRate(s.r_frame_rate),
            pixelFormat: s.pix_fmt,
            bitRate: s.bit_rate ? Number(s.bit_rate) : (s.tags?.BPS ? Number(s.tags.BPS) : undefined),
            videoCodecFamily: normalizeVideoCodec(codecName)
          });
        } else if (s.codec_type === 'audio') {
          const codecName = s.codec_name || 'unknown';
          audioTracks.push({
            index: s.index,
            type: 'audio',
            codecName,
            codecLongName: s.codec_long_name,
            profile: s.profile,
            language: lang,
            title,
            isDefault,
            isForced,
            sampleRate: s.sample_rate ? Number(s.sample_rate) : undefined,
            channels: s.channels,
            channelLayout: s.channel_layout,
            bitRate: s.bit_rate ? Number(s.bit_rate) : (s.tags?.BPS ? Number(s.tags.BPS) : undefined),
            audioCodecFamily: normalizeAudioCodec(codecName)
          });
        } else if (s.codec_type === 'subtitle') {
          const codecName = s.codec_name || 'unknown';
          subtitleTracks.push({
            index: s.index,
            type: 'subtitle',
            codecName,
            codecLongName: s.codec_long_name,
            language: lang,
            title,
            isDefault,
            isForced,
            isTextSubtitle: isTextSubtitleCodec(codecName) && !isBitmapSubtitleCodec(codecName)
          });
        }
      }

      const duration = format.duration ? Number(format.duration) : 0;
      const container = normalizeContainerFormat(format.format_name, filePath);

      if (videoTracks.length === 0 && audioTracks.length === 0) {
        return {
          success: false,
          filePath,
          fileSize: stats.size,
          container,
          formatName: format.format_name,
          formatLongName: format.format_long_name,
          duration: Number.isFinite(duration) ? duration : 0,
          videoTracks,
          audioTracks,
          subtitleTracks,
          errorCode: 'no_playable_stream',
          error: 'No playable video or audio streams were found in this file.'
        };
      }

      return {
        success: true,
        filePath,
        fileSize: stats.size,
        container,
        formatName: format.format_name,
        formatLongName: format.format_long_name,
        duration: Number.isFinite(duration) && duration > 0 ? duration : 0,
        bitRate: format.bit_rate ? Number(format.bit_rate) : undefined,
        videoTracks,
        audioTracks,
        subtitleTracks
      };
    } catch (err) {
      const e = err as { stderr?: string; message?: string };
      const stderrText = (e?.stderr || e?.message || '').trim();
      const lower = stderrText.toLowerCase();
      const isCorrupt =
        lower.includes('invalid data') ||
        lower.includes('ebml') ||
        lower.includes('moov atom') ||
        lower.includes('end of file') ||
        lower.includes('header missing') ||
        lower.includes('could not find codec parameters');

      logger.error(`FFprobe failed for ${filePath}`, stderrText);
      return {
        success: false,
        filePath,
        fileSize: stats.size,
        container: normalizeContainerFormat(undefined, filePath),
        duration: 0,
        videoTracks: [],
        audioTracks: [],
        subtitleTracks: [],
        errorCode: isCorrupt ? 'corrupted_file' : 'ffprobe_failed',
        error: stderrText
          ? stderrText.split(/\r?\n/).slice(-2).join(' ')
          : 'FFprobe could not parse this media file.'
      };
    }
  }

  private buildRemuxArgs(
    inputPath: string,
    outputPath: string,
    req: MediaPrepareRequest,
    hasAudio: boolean,
    audioStreamIndex: number | null,
    targetContainer: 'mp4' | 'webm'
  ): string[] {
    const args: string[] = ['-y', '-hide_banner', '-loglevel', 'error', '-i', inputPath];

    // Map primary video (if any) and selected audio stream (if any)
    args.push('-map', '0:v:0?');
    if (hasAudio && audioStreamIndex !== null) {
      args.push('-map', `0:${audioStreamIndex}`);
    } else if (hasAudio) {
      args.push('-map', '0:a:0?');
    }

    // Video stream: always lossless copy in remux mode
    args.push('-c:v', 'copy');

    // Audio stream: copy if compatible, or audio-only convert to AAC (MP4) / Opus (WebM)
    if (hasAudio) {
      if (req.copyAudio) {
        args.push('-c:a', 'copy');
      } else if (targetContainer === 'webm') {
        args.push('-c:a', 'libopus', '-b:a', '160k', '-ac', '2');
      } else {
        args.push('-c:a', 'aac', '-b:a', '192k', '-ac', '2');
      }
    }

    if (targetContainer === 'mp4') {
      args.push('-strict', '-2', '-movflags', '+faststart', '-sn', '-f', 'mp4');
    } else {
      args.push('-sn', '-f', 'webm');
    }

    args.push('-progress', 'pipe:1', '-nostats', outputPath);
    return args;
  }

  private buildTranscodeArgs(
    inputPath: string,
    outputPath: string,
    encoder: string,
    copyAudio: boolean,
    hasAudio: boolean,
    audioStreamIndex: number | null
  ): string[] {
    const args: string[] = ['-y', '-hide_banner', '-loglevel', 'error'];

    if (encoder === 'h264_vaapi') {
      args.push('-vaapi_device', '/dev/dri/renderD128');
    }

    args.push('-i', inputPath);
    args.push('-map', '0:v:0?');
    if (hasAudio && audioStreamIndex !== null) {
      args.push('-map', `0:${audioStreamIndex}`);
    } else if (hasAudio) {
      args.push('-map', '0:a:0?');
    }

    if (encoder === 'h264_vaapi') {
      args.push('-vf', 'format=nv12,hwupload', '-c:v', 'h264_vaapi', '-qp', '22');
    } else if (encoder === 'h264_nvenc') {
      args.push('-c:v', 'h264_nvenc', '-preset', 'p4', '-cq', '22', '-pix_fmt', 'yuv420p');
    } else if (encoder === 'h264_qsv') {
      args.push('-c:v', 'h264_qsv', '-global_quality', '22');
    } else if (encoder === 'h264_videotoolbox') {
      args.push('-c:v', 'h264_videotoolbox', '-q:v', '65', '-pix_fmt', 'yuv420p');
    } else {
      args.push(
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '20',
        '-pix_fmt',
        'yuv420p',
        '-profile:v',
        'high'
      );
    }

    if (hasAudio) {
      if (copyAudio) {
        args.push('-c:a', 'copy');
      } else {
        args.push('-c:a', 'aac', '-b:a', '192k', '-ac', '2');
      }
    }

    args.push('-movflags', '+faststart', '-sn', '-f', 'mp4', '-progress', 'pipe:1', '-nostats', outputPath);
    return args;
  }

  private runFfmpegJob(params: {
    jobId: string;
    ffmpegPath: string;
    args: string[];
    tempPath: string;
    inputPath: string;
    strategy: 'remux' | 'transcode';
    duration: number;
    encoder?: string;
    onProgress?: (progress: MediaProcessProgress) => void;
  }): Promise<{ ok: boolean; canceled: boolean; stderr: string }> {
    return new Promise((resolve) => {
      const child = spawn(params.ffmpegPath, params.args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true
      });

      const job: ActiveJob = {
        process: child,
        tempPath: params.tempPath,
        canceled: false
      };
      this.activeJobs.set(params.jobId, job);

      let stderr = '';
      let stdoutBuf = '';
      let lastEmit = 0;
      let latestFps: number | undefined;
      let latestSpeed: string | undefined;

      const emit = (stage: string, percent: number, currentTimeSec?: number, force = false) => {
        if (!params.onProgress) return;
        const now = Date.now();
        if (!force && now - lastEmit < 120) return;
        lastEmit = now;
        params.onProgress({
          jobId: params.jobId,
          filePath: params.inputPath,
          strategy: params.strategy,
          stage,
          percent: Math.max(0, Math.min(99, Math.round(percent))),
          fps: latestFps,
          speed: latestSpeed,
          currentTimeSec,
          encoder: params.encoder
        });
      };

      child.stdout?.on('data', (chunk: Buffer) => {
        stdoutBuf += chunk.toString('utf8');
        const lines = stdoutBuf.split(/\r?\n/);
        stdoutBuf = lines.pop() || '';

        for (const line of lines) {
          const eq = line.indexOf('=');
          if (eq === -1) continue;
          const key = line.slice(0, eq).trim();
          const val = line.slice(eq + 1).trim();

          if (key === 'fps') {
            const parsed = Number(val);
            if (Number.isFinite(parsed) && parsed > 0) latestFps = Math.round(parsed);
          } else if (key === 'speed') {
            if (val && val !== 'N/A') latestSpeed = val;
          } else if (key === 'out_time_us' || key === 'out_time_ms') {
            const us = Number(val);
            if (Number.isFinite(us) && us >= 0) {
              const sec = us / 1_000_000;
              const pct = params.duration > 0 ? (sec / params.duration) * 98 : 45;
              const stage =
                params.strategy === 'remux'
                  ? 'Remuxing stream (lossless)...'
                  : `Transcoding video (${params.encoder || 'libx264'})...`;
              emit(stage, pct, sec);
            }
          } else if (key === 'progress' && val === 'end') {
            emit('Finalizing container index...', 99, params.duration, true);
          }
        }
      });

      child.stderr?.on('data', (chunk: Buffer) => {
        if (stderr.length < 32 * 1024) {
          stderr += chunk.toString('utf8');
        }
      });

      child.on('error', (err) => {
        this.activeJobs.delete(params.jobId);
        resolve({ ok: false, canceled: job.canceled, stderr: err.message });
      });

      child.on('close', (code) => {
        this.activeJobs.delete(params.jobId);
        resolve({ ok: code === 0 && !job.canceled, canceled: job.canceled, stderr: stderr.trim() });
      });
    });
  }

  /**
   * Executes remuxing (Strategy B) or transcoding (Strategy C) into confined userData/media-cache/.
   * Reuses deterministic cached outputs when unchanged.
   */
  public async preparePlayback(
    req: MediaPrepareRequest,
    onProgress?: (progress: MediaProcessProgress) => void
  ): Promise<MediaProcessResult> {
    let inputPath: string;
    let stats: fs.Stats;

    try {
      inputPath = validateInputPath(req.filePath);
      stats = await fs.promises.stat(inputPath);
      if (!stats.isFile()) {
        return {
          success: false,
          jobId: req.jobId,
          strategy: req.strategy,
          cached: false,
          errorCode: 'file_not_found',
          error: 'Input path is not a regular file.'
        };
      }
    } catch (err) {
      const mapped = mapFsError(err);
      return {
        success: false,
        jobId: req.jobId,
        strategy: req.strategy,
        cached: false,
        errorCode: mapped.errorCode,
        error: mapped.message
      };
    }

    const status = await getFfmpegStatus();
    if (!status.available || !status.ffmpegPath) {
      return {
        success: false,
        jobId: req.jobId,
        strategy: req.strategy,
        cached: false,
        errorCode: 'ffmpeg_missing',
        error: status.installInstructions
      };
    }

    const targetContainer: 'mp4' | 'webm' =
      req.strategy === 'transcode' ? 'mp4' : req.targetContainer || 'mp4';
    const audioIdx = req.audioStreamIndex ?? null;

    // Ensure cache directory and check for an existing valid cached output
    const cacheDir = this.ensureCacheDir();
    const cacheKey = this.buildCacheKey({
      filePath: inputPath,
      fileSize: stats.size,
      mtimeMs: stats.mtimeMs,
      strategy: req.strategy,
      targetContainer,
      audioStreamIndex: audioIdx,
      copyVideo: req.copyVideo,
      copyAudio: req.copyAudio
    });

    const outputPath = this.assertInsideCacheDir(path.join(cacheDir, `${cacheKey}.${targetContainer}`));

    try {
      const cachedStat = await fs.promises.stat(outputPath);
      if (cachedStat.isFile() && cachedStat.size > 0) {
        logger.info(`Media cache hit for ${inputPath} -> ${outputPath}`);
        onProgress?.({
          jobId: req.jobId,
          filePath: inputPath,
          strategy: req.strategy,
          stage: 'Ready (from cache)',
          percent: 100
        });
        return {
          success: true,
          jobId: req.jobId,
          strategy: req.strategy,
          cached: true,
          outputPath,
          mediaUrl: getMediaProtocolUrl(outputPath),
          outputSize: cachedStat.size,
          audioMode: audioIdx === null && req.copyAudio === false ? 'none' : req.copyAudio ? 'copy' : 'aac'
        };
      }
    } catch {
      // Cache miss — proceed to build output
    }

    // Cancel any existing job sharing this ID
    this.cancelJob(req.jobId);

    const probe = await this.probeFile(inputPath);
    if (!probe.success) {
      return {
        success: false,
        jobId: req.jobId,
        strategy: req.strategy,
        cached: false,
        errorCode: probe.errorCode || 'corrupted_file',
        error: probe.error || 'Could not inspect input file.'
      };
    }

    const duration = req.duration && req.duration > 0 ? req.duration : probe.duration;
    const hasAudio = probe.audioTracks.length > 0;
    const effectiveAudioIdx =
      hasAudio && audioIdx !== null && probe.audioTracks.some((t) => t.index === audioIdx)
        ? audioIdx
        : hasAudio
          ? (probe.audioTracks.find((t) => t.isDefault) || probe.audioTracks[0]).index
          : null;

    const tempPath = this.assertInsideCacheDir(
      path.join(cacheDir, `${cacheKey}.tmp.${process.pid}.${Date.now()}.${targetContainer}`)
    );

    const cleanupTemp = async () => {
      await fs.promises.unlink(tempPath).catch(() => {});
    };

    try {
      if (req.strategy === 'remux') {
        onProgress?.({
          jobId: req.jobId,
          filePath: inputPath,
          strategy: 'remux',
          stage: 'Remuxing stream (lossless)...',
          percent: 2
        });

        const args = this.buildRemuxArgs(
          inputPath,
          tempPath,
          req,
          hasAudio,
          effectiveAudioIdx,
          targetContainer
        );

        const result = await this.runFfmpegJob({
          jobId: req.jobId,
          ffmpegPath: status.ffmpegPath,
          args,
          tempPath,
          inputPath,
          strategy: 'remux',
          duration,
          encoder: 'copy',
          onProgress
        });

        if (result.canceled) {
          await cleanupTemp();
          return {
            success: false,
            jobId: req.jobId,
            strategy: 'remux',
            cached: false,
            canceled: true,
            errorCode: 'process_canceled',
            error: 'Remux canceled.'
          };
        }

        if (!result.ok) {
          await cleanupTemp();
          logger.error(`FFmpeg remux failed for ${inputPath}`, result.stderr);
          return {
            success: false,
            jobId: req.jobId,
            strategy: 'remux',
            cached: false,
            errorCode: 'process_failed',
            error: result.stderr || 'FFmpeg remux failed.'
          };
        }

        await fs.promises.rename(tempPath, outputPath);
        const outStat = await fs.promises.stat(outputPath);
        void this.evictCacheIfNeeded(outputPath);

        return {
          success: true,
          jobId: req.jobId,
          strategy: 'remux',
          cached: false,
          outputPath,
          mediaUrl: getMediaProtocolUrl(outputPath),
          outputSize: outStat.size,
          encoderUsed: 'copy',
          audioMode: !hasAudio ? 'none' : req.copyAudio ? 'copy' : 'aac'
        };
      }

      // Strategy C: Transcode to H.264 — try hardware encoder first if enabled, fallback to libx264
      const encoderOrder: string[] = [];
      if (req.preferHardwareAccel !== false && status.hardwareEncoders.length > 0) {
        encoderOrder.push(...status.hardwareEncoders);
      }
      if (status.hasLibx264) {
        encoderOrder.push('libx264');
      }

      if (encoderOrder.length === 0) {
        return {
          success: false,
          jobId: req.jobId,
          strategy: 'transcode',
          cached: false,
          errorCode: 'process_failed',
          error: 'Installed FFmpeg build does not provide an H.264 encoder (libx264 or hardware encoder).'
        };
      }

      let lastStderr = '';
      for (const encoder of encoderOrder) {
        onProgress?.({
          jobId: req.jobId,
          filePath: inputPath,
          strategy: 'transcode',
          stage: `Transcoding video (${encoder})...`,
          percent: 2,
          encoder
        });

        const args = this.buildTranscodeArgs(
          inputPath,
          tempPath,
          encoder,
          req.copyAudio,
          hasAudio,
          effectiveAudioIdx
        );

        const result = await this.runFfmpegJob({
          jobId: req.jobId,
          ffmpegPath: status.ffmpegPath,
          args,
          tempPath,
          inputPath,
          strategy: 'transcode',
          duration,
          encoder,
          onProgress
        });

        if (result.canceled) {
          await cleanupTemp();
          return {
            success: false,
            jobId: req.jobId,
            strategy: 'transcode',
            cached: false,
            canceled: true,
            errorCode: 'process_canceled',
            error: 'Transcode canceled.'
          };
        }

        if (result.ok) {
          await fs.promises.rename(tempPath, outputPath);
          const outStat = await fs.promises.stat(outputPath);
          void this.evictCacheIfNeeded(outputPath);

          return {
            success: true,
            jobId: req.jobId,
            strategy: 'transcode',
            cached: false,
            outputPath,
            mediaUrl: getMediaProtocolUrl(outputPath),
            outputSize: outStat.size,
            encoderUsed: encoder,
            audioMode: !hasAudio ? 'none' : req.copyAudio ? 'copy' : 'aac'
          };
        }

        lastStderr = result.stderr;
        await cleanupTemp();
        logger.warn(`FFmpeg transcode with ${encoder} failed; trying next encoder if available.`, lastStderr);
      }

      return {
        success: false,
        jobId: req.jobId,
        strategy: 'transcode',
        cached: false,
        errorCode: 'process_failed',
        error: lastStderr || 'FFmpeg transcoding failed across all available encoders.'
      };
    } catch (err) {
      await cleanupTemp();
      const msg = err instanceof Error ? err.message : 'Unexpected FFmpeg error.';
      return {
        success: false,
        jobId: req.jobId,
        strategy: req.strategy,
        cached: false,
        errorCode: 'process_failed',
        error: msg
      };
    }
  }

  /**
   * Extracts an embedded text subtitle track (SRT, ASS, SSA, VTT, mov_text) as WebVTT string.
   */
  public async extractSubtitleAsVtt(
    rawPath: string,
    streamIndex: number
  ): Promise<ExtractedSubtitleResult> {
    if (!Number.isInteger(streamIndex) || streamIndex < 0) {
      return {
        success: false,
        streamIndex,
        format: 'webvtt',
        error: 'Invalid subtitle stream index.'
      };
    }

    let inputPath: string;
    try {
      inputPath = validateInputPath(rawPath);
    } catch (err) {
      return {
        success: false,
        streamIndex,
        format: 'webvtt',
        error: err instanceof Error ? err.message : 'Invalid file path.'
      };
    }

    const status = await getFfmpegStatus();
    if (!status.available || !status.ffmpegPath) {
      return {
        success: false,
        streamIndex,
        format: 'webvtt',
        error: status.installInstructions
      };
    }

    const probe = await this.probeFile(inputPath);
    if (!probe.success) {
      return {
        success: false,
        streamIndex,
        format: 'webvtt',
        error: probe.error || 'Could not inspect subtitle stream.'
      };
    }

    const track = probe.subtitleTracks.find((t) => t.index === streamIndex);
    if (!track) {
      return {
        success: false,
        streamIndex,
        format: 'webvtt',
        error: `Subtitle stream #${streamIndex} not found.`
      };
    }

    if (isBitmapSubtitleCodec(track.codecName) || !track.isTextSubtitle) {
      return {
        success: false,
        streamIndex,
        format: 'webvtt',
        isBitmapSubtitle: true,
        error: `Bitmap subtitle format (${track.codecName}) cannot be converted to WebVTT text.`
      };
    }

    try {
      const { stdout } = await execFileAsync(
        status.ffmpegPath,
        [
          '-v',
          'error',
          '-i',
          inputPath,
          '-map',
          `0:${streamIndex}`,
          '-f',
          'webvtt',
          'pipe:1'
        ],
        {
          timeout: SUBTITLE_TIMEOUT_MS,
          maxBuffer: MAX_SUBTITLE_BYTES,
          windowsHide: true
        }
      );

      return {
        success: true,
        streamIndex,
        format: 'webvtt',
        vttContent: stdout
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Subtitle extraction failed.';
      return {
        success: false,
        streamIndex,
        format: 'webvtt',
        error: msg
      };
    }
  }

  public cancelJob(jobId: string): boolean {
    const active = this.activeJobs.get(jobId);
    if (!active) return false;

    active.canceled = true;
    try {
      active.process.kill('SIGTERM');
      setTimeout(() => {
        if (!active.process.killed) {
          try {
            active.process.kill('SIGKILL');
          } catch {
            // Process already exited
          }
        }
      }, 1500);
    } catch {
      // Ignore kill error
    }

    if (active.tempPath) {
      fs.promises.unlink(active.tempPath).catch(() => {});
    }
    this.activeJobs.delete(jobId);
    return true;
  }

  public cancelAll(): void {
    for (const jobId of Array.from(this.activeJobs.keys())) {
      this.cancelJob(jobId);
    }
  }

  public cleanup(): void {
    this.cancelAll();
  }
}

export const mediaProcessor = new MediaProcessorService();
