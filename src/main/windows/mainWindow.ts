import { BrowserWindow, app, dialog, shell } from 'electron';
import fs from 'fs';
import path from 'path';
import { IPC_CHANNELS } from '../../shared/constants';
import { WindowState } from '../../shared/types';
import { getWindowChromeConfig, RuntimePlatform } from '../../shared/windowChrome';
import { logger } from '../services/logger';
import { storeService } from '../services/storeService';
import { buildLoadErrorPageUrl, resolveRendererLoadTarget } from './rendererLoader';

let mainWindow: BrowserWindow | null = null;

function resolveAppIconPath(): string | undefined {
  const candidates = [
    path.join(__dirname, '../dist/icon.png'),
    path.join(__dirname, '../public/icon.png'),
    path.join(__dirname, '../build/icon.png')
  ];
  return candidates.find((candidate) => fs.existsSync(candidate));
}

export function getMainWindow(): BrowserWindow | null {
  return mainWindow;
}

export function createMainWindow(): BrowserWindow {
  const savedState = storeService.getWindowState();
  const appIconPath = resolveAppIconPath();
  const platform: RuntimePlatform =
    process.platform === 'linux' || process.platform === 'darwin' || process.platform === 'win32'
      ? process.platform
      : 'other';
  const chromeConfig = getWindowChromeConfig(platform, true);

  logger.info(
    `Window chrome config: platform=${platform}, frame=${chromeConfig.useNativeFrame}, titleBarStyle=${chromeConfig.titleBarStyle}`
  );

  const defaultWidth = 1100;
  const defaultHeight = 720;

  mainWindow = new BrowserWindow({
    width: savedState?.width || defaultWidth,
    height: savedState?.height || defaultHeight,
    x: savedState?.x,
    y: savedState?.y,
    minWidth: 880,
    minHeight: 520,
    backgroundColor: '#050505',
    show: false, // Show when ready to prevent flicker
    frame: chromeConfig.useNativeFrame,
    titleBarStyle: chromeConfig.titleBarStyle,
    title: 'Cine Media Player',
    ...(appIconPath ? { icon: appIconPath } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false, // Required for custom preload protocol bridge
      webSecurity: true,
      autoplayPolicy: 'no-user-gesture-required'
    }
  });

  // Restore maximized state if saved
  if (savedState?.isMaximized) {
    mainWindow.maximize();
  }

  // Restore always on top state
  const savedAlwaysOnTop = storeService.get<boolean>('alwaysOnTop', false);
  if (savedAlwaysOnTop) {
    mainWindow.setAlwaysOnTop(true, 'floating');
  }

  // Notify renderer of current window state
  const broadcastWindowState = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const bounds = mainWindow.getBounds();
    const state: WindowState = {
      width: bounds.width,
      height: bounds.height,
      x: bounds.x,
      y: bounds.y,
      isMaximized: mainWindow.isMaximized(),
      isFullScreen: mainWindow.isFullScreen()
    };
    storeService.saveWindowState(state);
    mainWindow.webContents.send(IPC_CHANNELS.WINDOW_STATE_CHANGED, state);
  };

  mainWindow.on('resize', broadcastWindowState);
  mainWindow.on('move', broadcastWindowState);
  mainWindow.on('maximize', broadcastWindowState);
  mainWindow.on('unmaximize', broadcastWindowState);
  mainWindow.on('enter-full-screen', broadcastWindowState);
  mainWindow.on('leave-full-screen', broadcastWindowState);

  // Prevent external link navigation in the same window
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https:') || url.startsWith('http:')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  // Show gracefully when DOM is rendered
  mainWindow.once('ready-to-show', () => {
    if (mainWindow) {
      mainWindow.show();
      broadcastWindowState();
      logger.info('Main window shown');
    }
  });

  // Handle Close behavior (check if minimize to tray is enabled)
  mainWindow.on('close', (event) => {
    const minimizeToTray = storeService.get<boolean>('minimizeToTray', false);
    // If not quitting app and minimizeToTray is on, hide instead of close
    if (minimizeToTray && !(app as unknown as { isQuitting?: boolean }).isQuitting) {
      event.preventDefault();
      mainWindow?.hide();
      logger.info('Window minimized to tray');
      return false;
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // Renderer load error, crash, and unresponsiveness handling
  let showingFallbackError = false;
  const showFallbackError = (title: string, message: string, detail?: string) => {
    if (!mainWindow || mainWindow.isDestroyed() || showingFallbackError) return;
    showingFallbackError = true;
    const errorUrl = buildLoadErrorPageUrl(title, message, detail);
    mainWindow.loadURL(errorUrl).catch((err) => {
      logger.error('Failed to display fallback error page', err);
    });
    if (!mainWindow.isVisible()) {
      mainWindow.show();
    }
  };

  mainWindow.webContents.on(
    'did-fail-load',
    (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      // Ignore aborted navigations (-3) and non-main-frame resources
      if (!isMainFrame || errorCode === -3) return;
      logger.error(
        `Renderer failed to load main frame (code=${errorCode}, desc=${errorDescription}, url=${validatedURL})`
      );
      showFallbackError(
        'Cine Media Player failed to load',
        'The application interface could not be loaded. Please check the diagnostic details below.',
        `URL: ${validatedURL}\nError: ${errorDescription} (${errorCode})\nPackaged: ${app.isPackaged}`
      );
    }
  );

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    logger.error(
      `Renderer process gone (reason=${details.reason}, exitCode=${details.exitCode})`
    );
    if (!mainWindow || mainWindow.isDestroyed() || details.reason === 'clean-exit') return;
    dialog
      .showMessageBox(mainWindow, {
        type: 'error',
        title: 'Cine Media Player',
        message: 'The player interface stopped unexpectedly.',
        detail: `Reason: ${details.reason} (exit code ${details.exitCode})`,
        buttons: ['Reload Player', 'Quit'],
        defaultId: 0,
        cancelId: 1
      })
      .then(({ response }) => {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        if (response === 0) {
          showingFallbackError = false;
          mainWindow.webContents.reload();
        } else {
          (app as unknown as { isQuitting?: boolean }).isQuitting = true;
          app.quit();
        }
      })
      .catch(() => {});
  });

  mainWindow.on('unresponsive', () => {
    logger.warn('Main window renderer became unresponsive.');
  });

  mainWindow.on('responsive', () => {
    logger.info('Main window renderer became responsive again.');
  });

  // Resolve environment-aware renderer target (app.isPackaged ALWAYS uses loadFile)
  const target = resolveRendererLoadTarget({
    isPackaged: app.isPackaged,
    devServerUrl: process.env.VITE_DEV_SERVER_URL,
    nodeEnv: process.env.NODE_ENV,
    dirname: __dirname,
    appPath: app.getAppPath(),
    fileExists: (candidate) => fs.existsSync(candidate)
  });

  logger.info(
    `Renderer load config: isPackaged=${app.isPackaged}, mode=${target.mode}, htmlPath=${target.htmlPath}, htmlExists=${target.htmlExists}`
  );

  if (target.mode === 'dev-server' && target.url) {
    logger.info(`Loading renderer from dev server: ${target.url}`);
    mainWindow.loadURL(target.url).catch((err) => {
      logger.error(`Failed to load dev server URL: ${target.url}`, err);
    });
  } else {
    if (!target.htmlExists) {
      logger.error(
        `Production renderer HTML not found. Checked: ${target.candidates.join(', ')}`
      );
      showFallbackError(
        'Application files missing',
        'The compiled interface (dist/index.html) could not be found inside the package.',
        `Checked paths:\n${target.candidates.join('\n')}`
      );
    } else {
      logger.info(`Loading production renderer file: ${target.htmlPath}`);
      mainWindow.loadFile(target.htmlPath).catch((err) => {
        logger.error(`Failed to load production HTML file: ${target.htmlPath}`, err);
      });
    }
  }

  return mainWindow;
}
