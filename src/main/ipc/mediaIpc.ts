import { ipcMain } from 'electron';
import { IPC_CHANNELS } from '../../shared/constants';
import { MediaPrepareRequest } from '../../shared/types';
import { getFfmpegStatus } from '../services/mediaBinary';
import { mediaProcessor } from '../services/mediaProcessor';

export function registerMediaIpc(): void {
  ipcMain.handle(IPC_CHANNELS.MEDIA_GET_FFMPEG_STATUS, async (_event, forceRefresh?: boolean) => {
    return getFfmpegStatus(Boolean(forceRefresh));
  });

  ipcMain.handle(IPC_CHANNELS.MEDIA_PROBE_FILE, async (_event, filePath: string) => {
    return mediaProcessor.probeFile(filePath);
  });

  ipcMain.handle(IPC_CHANNELS.MEDIA_PREPARE_PLAYBACK, async (event, req: MediaPrepareRequest) => {
    if (!req || typeof req !== 'object' || !req.filePath || !req.jobId) {
      return {
        success: false,
        jobId: req?.jobId || 'invalid',
        strategy: req?.strategy || 'remux',
        cached: false,
        errorCode: 'process_failed',
        error: 'Invalid media preparation request.'
      };
    }

    return mediaProcessor.preparePlayback(req, (progress) => {
      if (!event.sender.isDestroyed()) {
        event.sender.send(IPC_CHANNELS.MEDIA_PROCESS_PROGRESS, progress);
      }
    });
  });

  ipcMain.handle(IPC_CHANNELS.MEDIA_CANCEL_PROCESS, async (_event, jobId?: string) => {
    if (jobId) {
      return mediaProcessor.cancelJob(jobId);
    }
    mediaProcessor.cancelAll();
    return true;
  });

  ipcMain.handle(
    IPC_CHANNELS.MEDIA_EXTRACT_SUBTITLE,
    async (_event, filePath: string, streamIndex: number) => {
      return mediaProcessor.extractSubtitleAsVtt(filePath, streamIndex);
    }
  );

  ipcMain.handle(IPC_CHANNELS.MEDIA_CLEAR_CACHE, async () => {
    return mediaProcessor.clearCache();
  });
}
