import React, { useState, useEffect, useMemo } from 'react';
import { Minus, Square, Copy, X, Pin, PinOff, Film } from 'lucide-react';
import { getWindowChromeConfig, RuntimePlatform } from '../../shared/windowChrome';
import {
  isElectron,
  windowMinimize,
  windowMaximize,
  windowClose,
  setAlwaysOnTop,
  getAlwaysOnTop
} from '../../services/electronService';

interface TitleBarProps {
  title?: string;
  onOpenSettings?: () => void;
  onOpenShortcuts?: () => void;
}

export const TitleBar: React.FC<TitleBarProps> = ({ title }) => {
  const [isMaximized, setIsMaximized] = useState(false);
  const [alwaysOnTop, setAlwaysOnTopState] = useState(false);

  const electronAvailable = isElectron();
  const platform: RuntimePlatform = electronAvailable
    ? window.electronAPI?.platform || 'other'
    : 'other';

  const chrome = useMemo(
    () => getWindowChromeConfig(platform, electronAvailable),
    [platform, electronAvailable]
  );

  useEffect(() => {
    if (!electronAvailable || !window.electronAPI) return;

    if (chrome.showPinButton) {
      getAlwaysOnTop().then(setAlwaysOnTopState).catch(() => {});
    }

    if (!chrome.showCustomWindowControls) return;

    window.electronAPI.isMaximized().then(setIsMaximized).catch(() => {});
    const cleanup = window.electronAPI.onWindowStateChange((state) => {
      setIsMaximized(state.isMaximized);
    });

    return () => cleanup();
  }, [electronAvailable, chrome.showPinButton, chrome.showCustomWindowControls]);

  const handleToggleAlwaysOnTop = async () => {
    const next = !alwaysOnTop;
    const res = await setAlwaysOnTop(next);
    setAlwaysOnTopState(res);
  };

  const dragStyle = chrome.enableDragRegion
    ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties)
    : undefined;
  const noDragStyle = chrome.enableDragRegion
    ? ({ WebkitAppRegion: 'no-drag' } as React.CSSProperties)
    : undefined;

  const hasRightActions = chrome.showPinButton || chrome.showCustomWindowControls;

  return (
    <div
      className={`w-full shrink-0 h-8 bg-[#0b0c10]/95 border-b border-white/10 flex items-center justify-between px-3 select-none text-xs text-gray-400 z-50 transition-colors ${
        chrome.reserveMacTrafficLightInset ? 'pl-[76px]' : ''
      }`}
      style={dragStyle}
    >
      {/* Left: App Logo and Brand */}
      <div className="flex items-center gap-2 shrink-0" style={noDragStyle}>
        <div className="w-4 h-4 rounded-md bg-gradient-to-tr from-cyan-500 to-blue-600 flex items-center justify-center p-0.5 shadow-sm">
          <Film className="w-3 h-3 text-black fill-black" />
        </div>
        <span className="font-bold tracking-wider text-[11px] text-gray-300">
          CINE MEDIA PLAYER
        </span>
      </div>

      {/* Center: Active View or Playing Title */}
      <div className="flex-1 text-center truncate px-4 text-[11px] text-gray-400 font-medium">
        {title || 'Desktop Media Engine'}
      </div>

      {/* Right: Platform-appropriate controls only (never duplicate native OS buttons) */}
      {hasRightActions && (
        <div className="flex items-center gap-0.5 shrink-0" style={noDragStyle}>
          {chrome.showPinButton && (
            <button
              type="button"
              onClick={handleToggleAlwaysOnTop}
              className={`p-1.5 rounded hover:bg-white/10 transition-colors ${
                alwaysOnTop ? 'text-cyan-400 bg-cyan-500/10' : 'text-gray-400 hover:text-gray-200'
              }`}
              title={alwaysOnTop ? 'Always on top (ON)' : 'Always on top (OFF)'}
              aria-label={alwaysOnTop ? 'Disable always on top' : 'Enable always on top'}
            >
              {alwaysOnTop ? <Pin className="w-3.5 h-3.5" /> : <PinOff className="w-3.5 h-3.5" />}
            </button>
          )}

          {chrome.showCustomWindowControls && (
            <>
              <button
                type="button"
                onClick={windowMinimize}
                className="p-1.5 rounded hover:bg-white/10 hover:text-white transition-colors"
                title="Minimize"
                aria-label="Minimize window"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={windowMaximize}
                className="p-1.5 rounded hover:bg-white/10 hover:text-white transition-colors"
                title={isMaximized ? 'Restore' : 'Maximize'}
                aria-label={isMaximized ? 'Restore window' : 'Maximize window'}
              >
                {isMaximized ? <Copy className="w-3.5 h-3.5" /> : <Square className="w-3.5 h-3.5" />}
              </button>

              <button
                type="button"
                onClick={windowClose}
                className="p-1.5 rounded hover:bg-red-600 hover:text-white transition-colors"
                title="Close"
                aria-label="Close window"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
};
