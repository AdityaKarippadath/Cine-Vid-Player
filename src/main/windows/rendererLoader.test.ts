import assert from 'node:assert/strict';
import test from 'node:test';
import { buildLoadErrorPageUrl, escapeHtml, resolveRendererLoadTarget } from './rendererLoader';

test('packaged app always loads production dist/index.html even when NODE_ENV is undefined or VITE_DEV_SERVER_URL is set', () => {
  const target = resolveRendererLoadTarget({
    isPackaged: true,
    devServerUrl: 'http://localhost:3000',
    nodeEnv: undefined,
    dirname: '/opt/Cine Media Player/resources/app.asar/dist-electron',
    appPath: '/opt/Cine Media Player/resources/app.asar',
    fileExists: (p) => p.endsWith('app.asar/dist/index.html')
  });

  assert.equal(target.mode, 'production-file');
  assert.equal(target.url, undefined);
  assert.equal(target.htmlExists, true);
  assert.equal(target.htmlPath, '/opt/Cine Media Player/resources/app.asar/dist/index.html');
});

test('packaged app reports missing HTML cleanly instead of falling back to localhost', () => {
  const target = resolveRendererLoadTarget({
    isPackaged: true,
    devServerUrl: undefined,
    nodeEnv: 'development',
    dirname: '/opt/Cine Media Player/resources/app.asar/dist-electron',
    appPath: '/opt/Cine Media Player/resources/app.asar',
    fileExists: () => false
  });

  assert.equal(target.mode, 'production-file');
  assert.equal(target.url, undefined);
  assert.equal(target.htmlExists, false);
});

test('unpackaged app prefers explicit VITE_DEV_SERVER_URL for HMR', () => {
  const target = resolveRendererLoadTarget({
    isPackaged: false,
    devServerUrl: 'http://127.0.0.1:5173',
    nodeEnv: undefined,
    dirname: '/app/dist-electron',
    appPath: '/app',
    fileExists: () => true
  });

  assert.equal(target.mode, 'dev-server');
  assert.equal(target.url, 'http://127.0.0.1:5173');
});

test('unpackaged app with NODE_ENV=development loads localhost:3000', () => {
  const target = resolveRendererLoadTarget({
    isPackaged: false,
    nodeEnv: 'development',
    dirname: '/app/dist-electron',
    appPath: '/app',
    fileExists: () => true
  });

  assert.equal(target.mode, 'dev-server');
  assert.equal(target.url, 'http://localhost:3000');
});

test('unpackaged app without dev env uses compiled dist/index.html when present', () => {
  const target = resolveRendererLoadTarget({
    isPackaged: false,
    nodeEnv: undefined,
    dirname: '/app/dist-electron',
    appPath: '/app',
    fileExists: (p) => p === '/app/dist/index.html'
  });

  assert.equal(target.mode, 'production-file');
  assert.equal(target.htmlExists, true);
  assert.equal(target.htmlPath, '/app/dist/index.html');
});

test('fallback error page escapes untrusted HTML characters safely', () => {
  assert.equal(escapeHtml('<script>alert("x")</script>'), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
  const url = buildLoadErrorPageUrl('Load Error', 'Could not load <app>', 'code=-102');
  assert.ok(url.startsWith('data:text/html;charset=utf-8,'));
  const decoded = decodeURIComponent(url.slice('data:text/html;charset=utf-8,'.length));
  assert.ok(decoded.includes('&lt;app&gt;'));
  assert.ok(!decoded.includes('<app>'));
});
