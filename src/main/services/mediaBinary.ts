import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import { FfmpegStatus } from '../../shared/types';
import { getFfmpegInstallInstructions } from '../../utils/playbackStrategy';
import { logger } from './logger';

const execFileAsync = promisify(execFile);

let cachedStatus: FfmpegStatus | null = null;
let pendingPromise: Promise<FfmpegStatus> | null = null;

function isExecutableFile(filePath: string): boolean {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return false;
    if (process.platform !== 'win32') {
      fs.accessSync(filePath, fs.constants.X_OK);
    }
    return true;
  } catch {
    return false;
  }
}

function getBinaryName(base: 'ffmpeg' | 'ffprobe'): string {
  return process.platform === 'win32' ? `${base}.exe` : base;
}

function findBundledBinaries(): { ffmpegPath: string; ffprobePath: string } | null {
  const resourcesPath = (process as unknown as { resourcesPath?: string }).resourcesPath;
  if (!resourcesPath) return null;

  const candidateDirs = [
    path.join(resourcesPath, 'ffmpeg'),
    path.join(resourcesPath, 'ffmpeg', process.platform),
    path.join(resourcesPath, 'bin')
  ];

  const ffmpegName = getBinaryName('ffmpeg');
  const ffprobeName = getBinaryName('ffprobe');

  for (const dir of candidateDirs) {
    const ffmpegPath = path.join(dir, ffmpegName);
    const ffprobePath = path.join(dir, ffprobeName);
    if (isExecutableFile(ffmpegPath) && isExecutableFile(ffprobePath)) {
      return { ffmpegPath, ffprobePath };
    }
  }
  return null;
}

function findInSystemPaths(base: 'ffmpeg' | 'ffprobe'): string | null {
  const binName = getBinaryName(base);
  const pathEnv = process.env.PATH || '';
  const separator = process.platform === 'win32' ? ';' : ':';
  const searchDirs = pathEnv.split(separator).filter(Boolean);

  // GUI launches (macOS .app / Linux .desktop) often have a minimal PATH
  if (process.platform === 'darwin') {
    searchDirs.push('/opt/homebrew/bin', '/usr/local/bin', '/opt/local/bin');
  } else if (process.platform === 'linux') {
    searchDirs.push('/usr/local/bin', '/usr/bin', '/bin', '/snap/bin');
  }

  const seen = new Set<string>();
  for (const dir of searchDirs) {
    const normalized = path.normalize(dir);
    if (seen.has(normalized)) continue;
    seen.add(normalized);

    const candidate = path.join(normalized, binName);
    if (isExecutableFile(candidate)) {
      return candidate;
    }
  }
  return null;
}

async function detectCapabilities(ffmpegPath: string): Promise<{
  version?: string;
  hardwareEncoders: string[];
  hasLibx264: boolean;
  hasLibvpxVp9: boolean;
  hasAac: boolean;
}> {
  let version: string | undefined;
  try {
    const { stdout } = await execFileAsync(ffmpegPath, ['-version'], {
      timeout: 5000,
      windowsHide: true
    });
    const firstLine = stdout.split(/\r?\n/)[0] || '';
    const match = /ffmpeg version\s+([^\s]+)/i.exec(firstLine);
    version = match ? match[1] : firstLine.trim().slice(0, 48);
  } catch {
    // Ignore version parse errors
  }

  const hardwareEncoders: string[] = [];
  let hasLibx264 = false;
  let hasLibvpxVp9 = false;
  let hasAac = false;

  try {
    const { stdout } = await execFileAsync(ffmpegPath, ['-hide_banner', '-encoders'], {
      timeout: 6000,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true
    });

    const preferredHw =
      process.platform === 'darwin'
        ? ['h264_videotoolbox']
        : process.platform === 'win32'
          ? ['h264_nvenc', 'h264_qsv', 'h264_amf']
          : ['h264_vaapi', 'h264_nvenc', 'h264_qsv'];

    for (const enc of preferredHw) {
      if (enc === 'h264_vaapi' && process.platform === 'linux' && !fs.existsSync('/dev/dri/renderD128')) {
        continue;
      }
      if (new RegExp(`\\b${enc}\\b`).test(stdout)) {
        hardwareEncoders.push(enc);
      }
    }

    hasLibx264 = /\blibx264\b/.test(stdout);
    hasLibvpxVp9 = /\blibvpx-vp9\b/.test(stdout);
    hasAac = /\baac\b/.test(stdout);
  } catch (err) {
    logger.warn('Could not enumerate FFmpeg encoders', err);
  }

  return { version, hardwareEncoders, hasLibx264, hasLibvpxVp9, hasAac };
}

/**
 * Discovers FFmpeg and FFprobe binaries safely without invoking a shell.
 * Prefers optional bundled binaries under resources/ffmpeg/, then falls back to system PATH.
 */
export async function getFfmpegStatus(forceRefresh = false): Promise<FfmpegStatus> {
  if (cachedStatus && !forceRefresh) return cachedStatus;
  if (pendingPromise && !forceRefresh) return pendingPromise;

  pendingPromise = (async () => {
    const installInstructions = getFfmpegInstallInstructions(process.platform);

    const bundled = findBundledBinaries();
    if (bundled) {
      const caps = await detectCapabilities(bundled.ffmpegPath);
      cachedStatus = {
        available: true,
        ffmpegPath: bundled.ffmpegPath,
        ffprobePath: bundled.ffprobePath,
        source: 'bundled',
        ...caps,
        installInstructions
      };
      logger.info(`FFmpeg detected (bundled ${caps.version || 'unknown'}) at ${bundled.ffmpegPath}`);
      return cachedStatus;
    }

    const systemFfmpeg = findInSystemPaths('ffmpeg');
    const systemFfprobe = findInSystemPaths('ffprobe');

    if (systemFfmpeg && systemFfprobe) {
      const caps = await detectCapabilities(systemFfmpeg);
      cachedStatus = {
        available: true,
        ffmpegPath: systemFfmpeg,
        ffprobePath: systemFfprobe,
        source: 'system',
        ...caps,
        installInstructions
      };
      logger.info(`FFmpeg detected (system ${caps.version || 'unknown'}) at ${systemFfmpeg}`);
      return cachedStatus;
    }

    cachedStatus = {
      available: false,
      source: 'missing',
      hardwareEncoders: [],
      hasLibx264: false,
      hasLibvpxVp9: false,
      hasAac: false,
      installInstructions
    };
    logger.warn(`FFmpeg/FFprobe not found. ${installInstructions}`);
    return cachedStatus;
  })();

  try {
    return await pendingPromise;
  } finally {
    pendingPromise = null;
  }
}
