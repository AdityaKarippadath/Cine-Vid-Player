import { protocol } from 'electron';
import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';
import { CUSTOM_MEDIA_PROTOCOL } from '../../shared/constants';
import { logger } from '../services/logger';

const MIME_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mkv': 'video/x-matroska',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.avi': 'video/x-msvideo',
  '.ogv': 'video/ogg',
  '.mpeg': 'video/mpeg',
  '.mpg': 'video/mpeg',
  '.ts': 'video/mp2t',
  '.wmv': 'video/x-ms-wmv',
  '.flv': 'video/x-flv',
  '.3gp': 'video/3gpp',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg'
};

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Range, Content-Type, Accept',
  'Access-Control-Expose-Headers': 'Accept-Ranges, Content-Length, Content-Range, Content-Type',
  'Accept-Ranges': 'bytes',
  'X-Content-Type-Options': 'nosniff'
};

function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_TYPES[ext] || 'application/octet-stream';
}

function resolveFilePathFromMediaUrl(rawUrl: string): string {
  let stripped = rawUrl.replace(new RegExp(`^${CUSTOM_MEDIA_PROTOCOL}:/{1,3}`), '');

  // Strip query string and hash fragment if present
  const queryIdx = stripped.indexOf('?');
  if (queryIdx !== -1) stripped = stripped.slice(0, queryIdx);
  const hashIdx = stripped.indexOf('#');
  if (hashIdx !== -1) stripped = stripped.slice(0, hashIdx);

  let filePath = decodeURIComponent(stripped);

  if (filePath.includes('\0')) {
    throw new Error('Invalid null byte in media path');
  }

  if (process.platform === 'win32' && /^[a-zA-Z]:[/\\]/.test(filePath)) {
    filePath = path.normalize(filePath);
  } else if (process.platform === 'win32' && /^[a-zA-Z][/\\]/.test(filePath)) {
    // Handle standard scheme normalization where 'C:/...' may become 'c/...'
    filePath = path.normalize(`${filePath[0].toUpperCase()}:${filePath.slice(1)}`);
  } else if (!filePath.startsWith('/')) {
    filePath = '/' + filePath;
  }

  return path.resolve(filePath);
}

function parseByteRange(
  rangeHeader: string,
  fileSize: number
): { start: number; end: number } | null {
  if (fileSize <= 0) return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match) return null;

  const [, startStr, endStr] = match;
  if (!startStr && !endStr) return null;

  if (!startStr) {
    // Suffix range: bytes=-500
    const suffixLength = Number.parseInt(endStr, 10);
    if (!Number.isFinite(suffixLength) || suffixLength <= 0) return null;
    const start = Math.max(0, fileSize - suffixLength);
    return { start, end: fileSize - 1 };
  }

  const start = Number.parseInt(startStr, 10);
  const end = endStr ? Number.parseInt(endStr, 10) : fileSize - 1;

  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    start >= fileSize ||
    end < start
  ) {
    return null;
  }

  return { start, end: Math.min(end, fileSize - 1) };
}

export function registerMediaPrivilegedScheme() {
  try {
    protocol.registerSchemesAsPrivileged([
      {
        scheme: CUSTOM_MEDIA_PROTOCOL,
        privileges: {
          standard: true,
          secure: true,
          supportFetchAPI: true,
          stream: true,
          bypassCSP: true,
          corsEnabled: true
        }
      }
    ]);
    logger.info(`Privileged scheme registered for '${CUSTOM_MEDIA_PROTOCOL}://'`);
  } catch (err) {
    logger.error('Failed to register privileged scheme', err);
  }
}

export function setupMediaProtocolHandler() {
  try {
    // Protocol handler for media:// - streams local files with true HTTP 206 byte-range support
    // and CORS headers so both main playback and hidden thumbnail canvas extraction work safely.
    protocol.handle(CUSTOM_MEDIA_PROTOCOL, async (request) => {
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: CORS_HEADERS });
      }

      try {
        const filePath = resolveFilePathFromMediaUrl(request.url);
        const stats = await fs.promises.stat(filePath);
        if (!stats.isFile()) {
          return new Response('Media path is not a file', { status: 404, headers: CORS_HEADERS });
        }

        const fileSize = stats.size;
        const mimeType = getMimeType(filePath);
        const rangeHeader = request.headers.get('range');

        logger.debug(`Streaming media protocol: ${request.url} -> ${filePath} (${rangeHeader || 'full'})`);

        if (rangeHeader) {
          const parsed = parseByteRange(rangeHeader, fileSize);
          if (!parsed) {
            return new Response(null, {
              status: 416,
              headers: {
                ...CORS_HEADERS,
                'Content-Range': `bytes */${fileSize}`
              }
            });
          }

          const { start, end } = parsed;
          const chunkSize = end - start + 1;
          const headers = {
            ...CORS_HEADERS,
            'Content-Type': mimeType,
            'Content-Length': String(chunkSize),
            'Content-Range': `bytes ${start}-${end}/${fileSize}`
          };

          if (request.method === 'HEAD') {
            return new Response(null, { status: 206, headers });
          }

          const nodeStream = fs.createReadStream(filePath, { start, end });
          const webStream = Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>;
          return new Response(webStream, { status: 206, headers });
        }

        if (fileSize === 0) {
          return new Response(request.method === 'HEAD' ? null : new Uint8Array(0), {
            status: 200,
            headers: {
              ...CORS_HEADERS,
              'Content-Type': mimeType,
              'Content-Length': '0'
            }
          });
        }

        const headers = {
          ...CORS_HEADERS,
          'Content-Type': mimeType,
          'Content-Length': String(fileSize)
        };

        if (request.method === 'HEAD') {
          return new Response(null, { status: 200, headers });
        }

        const nodeStream = fs.createReadStream(filePath);
        const webStream = Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>;
        return new Response(webStream, { status: 200, headers });
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        logger.error(`Error handling media protocol for ${request.url}`, err);
        if (code === 'EACCES' || code === 'EPERM') {
          return new Response('Access denied to media file', {
            status: 403,
            headers: CORS_HEADERS
          });
        }
        if (err instanceof Error && err.message.includes('null byte')) {
          return new Response('Invalid media path', {
            status: 400,
            headers: CORS_HEADERS
          });
        }
        return new Response('Media file not found or inaccessible', {
          status: 404,
          headers: CORS_HEADERS
        });
      }
    });

    logger.info(`Media protocol '${CUSTOM_MEDIA_PROTOCOL}://' handler active`);
  } catch (err) {
    logger.error('Failed to register media protocol handler', err);
  }
}
