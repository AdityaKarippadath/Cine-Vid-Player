export type RuntimePlatform = 'linux' | 'darwin' | 'win32' | 'other';

export interface WindowChromeConfig {
  /** Electron BrowserWindow `frame` option */
  useNativeFrame: boolean;
  /** Electron BrowserWindow `titleBarStyle` option */
  titleBarStyle: 'default' | 'hiddenInset' | 'hidden';
  /** Whether renderer should display custom Minimize / Maximize / Close buttons */
  showCustomWindowControls: boolean;
  /** Whether renderer should display Always-on-Top pin toggle (Electron only) */
  showPinButton: boolean;
  /** Whether header bar acts as a frameless drag region */
  enableDragRegion: boolean;
  /** Reserve left inset for macOS hiddenInset traffic light buttons */
  reserveMacTrafficLightInset: boolean;
}

/**
 * Computes consistent, platform-aware window decoration settings for both
 * Electron BrowserWindow creation and the React TitleBar renderer.
 * Ensures exactly ONE set of minimize/maximize/close controls on every platform.
 */
export function getWindowChromeConfig(
  platform: RuntimePlatform,
  isElectronRuntime: boolean
): WindowChromeConfig {
  if (!isElectronRuntime) {
    return {
      useNativeFrame: true,
      titleBarStyle: 'default',
      showCustomWindowControls: false,
      showPinButton: false,
      enableDragRegion: false,
      reserveMacTrafficLightInset: false
    };
  }

  switch (platform) {
    case 'linux':
      // Native GNOME/KDE title bar owns minimize, maximize, and close buttons
      return {
        useNativeFrame: true,
        titleBarStyle: 'default',
        showCustomWindowControls: false,
        showPinButton: true,
        enableDragRegion: false,
        reserveMacTrafficLightInset: false
      };

    case 'darwin':
      // Native macOS traffic lights inset into the window header
      return {
        useNativeFrame: false,
        titleBarStyle: 'hiddenInset',
        showCustomWindowControls: false,
        showPinButton: true,
        enableDragRegion: true,
        reserveMacTrafficLightInset: true
      };

    case 'win32':
      // Custom sleek frameless title bar owns minimize, maximize, and close buttons
      return {
        useNativeFrame: false,
        titleBarStyle: 'hidden',
        showCustomWindowControls: true,
        showPinButton: true,
        enableDragRegion: true,
        reserveMacTrafficLightInset: false
      };

    default:
      return {
        useNativeFrame: true,
        titleBarStyle: 'default',
        showCustomWindowControls: false,
        showPinButton: true,
        enableDragRegion: false,
        reserveMacTrafficLightInset: false
      };
  }
}
