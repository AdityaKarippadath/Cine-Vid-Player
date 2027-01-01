import path from 'path';

export interface RendererTargetInput {
  isPackaged: boolean;
  devServerUrl?: string;
  nodeEnv?: string;
  dirname: string;
  appPath: string;
  fileExists: (candidatePath: string) => boolean;
}

export interface RendererLoadTarget {
  mode: 'dev-server' | 'production-file';
  url?: string;
  htmlPath: string;
  htmlExists: boolean;
  candidates: string[];
}

/**
 * Resolves whether Electron should load a Vite dev server or the compiled dist/index.html.
 * Packaged applications ALWAYS use file-based loading and never attempt to reach localhost.
 */
export function resolveRendererLoadTarget(input: RendererTargetInput): RendererLoadTarget {
  const candidates = [
    path.join(input.dirname, '../dist/index.html'),
    path.join(input.appPath, 'dist/index.html')
  ];
  const uniqueCandidates = Array.from(new Set(candidates));
  const foundPath = uniqueCandidates.find((p) => input.fileExists(p));
  const htmlPath = foundPath || uniqueCandidates[0];
  const htmlExists = Boolean(foundPath);

  if (input.isPackaged) {
    return {
      mode: 'production-file',
      htmlPath,
      htmlExists,
      candidates: uniqueCandidates
    };
  }

  const trimmedDevUrl = input.devServerUrl?.trim();
  if (trimmedDevUrl) {
    return {
      mode: 'dev-server',
      url: trimmedDevUrl,
      htmlPath,
      htmlExists,
      candidates: uniqueCandidates
    };
  }

  if (input.nodeEnv === 'development' || !htmlExists) {
    return {
      mode: 'dev-server',
      url: 'http://localhost:3000',
      htmlPath,
      htmlExists,
      candidates: uniqueCandidates
    };
  }

  return {
    mode: 'production-file',
    htmlPath,
    htmlExists,
    candidates: uniqueCandidates
  };
}

/**
 * Escapes untrusted strings before embedding them in the built-in diagnostic error page.
 */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Builds a self-contained dark fallback data URL shown if the renderer fails to load.
 */
export function buildLoadErrorPageUrl(title: string, message: string, detail?: string): string {
  const safeTitle = escapeHtml(title);
  const safeMessage = escapeHtml(message);
  const safeDetail = detail ? `<pre class="detail">${escapeHtml(detail)}</pre>` : '';
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${safeTitle}</title>
<style>
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; background: #050505; color: #f4f4f5; font-family: system-ui, -apple-system, sans-serif; }
  .card { max-width: 520px; width: calc(100% - 48px); padding: 28px; border-radius: 16px; background: #101114; border: 1px solid rgba(255,255,255,0.1); box-shadow: 0 24px 48px rgba(0,0,0,0.6); }
  h1 { margin: 0 0 10px; font-size: 20px; color: #00F0FF; }
  p { margin: 0 0 14px; font-size: 13px; line-height: 1.5; color: #d4d4d8; }
  .detail { margin: 12px 0 0; padding: 12px; border-radius: 10px; background: #090a0d; border: 1px solid rgba(255,255,255,0.08); font-size: 11px; color: #a1a1aa; white-space: pre-wrap; word-break: break-word; font-family: ui-monospace, monospace; }
</style>
</head>
<body>
  <div class="card">
    <h1>${safeTitle}</h1>
    <p>${safeMessage}</p>
    ${safeDetail}
  </div>
</body>
</html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}
