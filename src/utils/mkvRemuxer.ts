/**
 * Legacy browser-mode remux stub.
 *
 * NOTE: Previous versions attempted to wrap raw MKV bytes in a Blob labeled
 * `video/webm; codecs="vp9, opus, vorbis"` without actually demuxing/remuxing
 * the container, which failed on real H.264/HEVC/AC-3/DTS/FLAC MKV files.
 *
 * Real lossless remuxing and H.264 transcoding are now performed in the Electron
 * main process via `src/main/services/mediaProcessor.ts` using FFmpeg/FFprobe.
 */

export interface RemuxProgressCallback {
  (progress: number, stage: string): void;
}

export interface RemuxResult {
  success: boolean;
  blobUrl?: string;
  blob?: Blob;
  outputSize?: number;
  error?: string;
  codecInfo?: string;
}

export async function remuxMkvToMp4(
  _file: File | Blob,
  _onProgress?: RemuxProgressCallback
): Promise<RemuxResult> {
  return {
    success: false,
    error:
      'In-browser MKV container remuxing is not supported because browsers cannot demux Matroska streams directly. Open this file in the Cine Media Player desktop app (Electron) with FFmpeg installed for lossless remuxing or H.264 transcoding.'
  };
}
