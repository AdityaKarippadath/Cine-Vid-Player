import React, { useState } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
  Maximize2,
  Minimize2,
  PictureInPicture,
  Subtitles,
  Gauge,
  Settings,
  Repeat,
  Sparkles,
  Bookmark,
  BookmarkPlus,
  Camera,
  AudioLines,
  Check
} from 'lucide-react';
import { PlaylistItem, PlayerSettings, SubtitleSettings, AspectRatioMode, VideoBookmark } from '../../types';
import { MediaTrackInfo } from '../../shared/types';
import { formatAudioCodecLabel } from '../../utils/playbackStrategy';
import { formatTime, formatRemainingTime } from '../../utils/formatTime';
import { Timeline } from '../Timeline/Timeline';
import { VolumeControl } from '../VolumeControl/VolumeControl';
import { PlaybackSpeedMenu } from '../PlaybackSpeed/PlaybackSpeedMenu';
import { SubtitleMenu } from '../SubtitleMenu/SubtitleMenu';
import { Tooltip } from '../Common/Tooltip';

interface PlayerControlsProps {
  currentVideo: PlaylistItem | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  bufferedPercent: number;
  volume: number;
  isMuted: boolean;
  playbackRate: number;
  isFullscreen: boolean;
  isPip: boolean;
  settings: PlayerSettings;
  subtitleSettings: SubtitleSettings;
  bookmarks?: VideoBookmark[];
  onTogglePlay: () => void;
  onSeek: (time: number) => void;
  onSeekRelative: (seconds: number) => void;
  onVolumeChange: (volume: number, muted?: boolean) => void;
  onToggleMute: () => void;
  onSelectSpeed: (speed: number) => void;
  onToggleFullscreen: () => void;
  onTogglePip: () => void;
  onNextVideo?: () => void;
  onPrevVideo?: () => void;
  onSelectSubtitleTrack: (trackId: string | null) => void;
  onAddCustomSubtitleTrack: (track: any) => void;
  onUpdateSubtitleSettings: (settings: Partial<SubtitleSettings>) => void;
  onUpdatePlayerSettings: (settings: Partial<PlayerSettings>) => void;
  onToggleSettings: () => void;
  onToggleBookmarks?: () => void;
  onQuickAddBookmark?: () => void;
  onSelectBookmark?: (bookmark: VideoBookmark) => void;
  onTakeScreenshot?: () => void;
  activeVideoUrl?: string;
  audioTracks?: MediaTrackInfo[];
  selectedAudioStreamIndex?: number | null;
  onSelectAudioTrack?: (streamIndex: number) => void;
}

export const PlayerControls: React.FC<PlayerControlsProps> = ({
  currentVideo,
  isPlaying,
  currentTime,
  duration,
  bufferedPercent,
  volume,
  isMuted,
  playbackRate,
  isFullscreen,
  isPip,
  settings,
  subtitleSettings,
  bookmarks = [],
  onTogglePlay,
  onSeek,
  onSeekRelative,
  onVolumeChange,
  onToggleMute,
  onSelectSpeed,
  onToggleFullscreen,
  onTogglePip,
  onNextVideo,
  onPrevVideo,
  onSelectSubtitleTrack,
  onAddCustomSubtitleTrack,
  onUpdateSubtitleSettings,
  onUpdatePlayerSettings,
  onToggleSettings,
  onToggleBookmarks,
  onQuickAddBookmark,
  onSelectBookmark,
  onTakeScreenshot,
  activeVideoUrl,
  audioTracks = [],
  selectedAudioStreamIndex = null,
  onSelectAudioTrack
}) => {
  const [showSpeedMenu, setShowSpeedMenu] = useState(false);
  const [showSubMenu, setShowSubMenu] = useState(false);
  const [showAudioMenu, setShowAudioMenu] = useState(false);
  const [showRemainingTime, setShowRemainingTime] = useState(settings.showRemainingTime ?? false);

  const formattedCurrentTime = formatTime(currentTime, duration >= 3600);
  const formattedDuration = showRemainingTime
    ? formatRemainingTime(currentTime, duration)
    : formatTime(duration, duration >= 3600);

  const currentVideoBookmarks = bookmarks.filter((bm) => currentVideo && bm.videoId === currentVideo.id);

  return (
    <div className="absolute bottom-0 left-0 right-0 z-40 px-4 md:px-6 pb-4 pt-8 bg-gradient-to-t from-black/95 via-black/70 to-transparent pointer-events-auto transition-opacity duration-200 flex flex-col gap-2">
      {/* 1. Timeline Scrubber */}
      <div className="w-full">
        <Timeline
          currentTime={currentTime}
          duration={duration}
          bufferedPercent={bufferedPercent}
          onSeek={onSeek}
          accentColor={settings.themeAccent || '#00F0FF'}
          bookmarks={currentVideoBookmarks}
          onSelectBookmark={onSelectBookmark}
          videoId={currentVideo?.id}
          videoUrl={activeVideoUrl || currentVideo?.url}
        />
      </div>

      {/* 2. Control Buttons Row */}
      <div className="flex items-center justify-between gap-2 md:gap-4 select-none">
        {/* Left Side: Playback buttons, skip, playlist nav, volume */}
        <div className="flex items-center gap-1 sm:gap-2">
          {/* Previous Video */}
          <Tooltip content="Previous Video" shortcut="Shift+P">
            <button
              type="button"
              onClick={onPrevVideo}
              aria-label="Previous Video"
              className="p-2 rounded-xl text-gray-300 hover:text-white hover:bg-white/10 transition-colors"
            >
              <SkipBack className="w-4 h-4 fill-current" />
            </button>
          </Tooltip>

          {/* Skip Backward 10s */}
          <Tooltip content={`Rewind ${settings.skipSeconds}s`} shortcut="←">
            <button
              type="button"
              onClick={() => onSeekRelative(-settings.skipSeconds)}
              aria-label={`Skip backward ${settings.skipSeconds} seconds`}
              className="p-2 rounded-xl text-gray-300 hover:text-cyan-400 hover:bg-white/10 transition-colors flex items-center gap-0.5 group"
            >
              <RotateCcw className="w-4 h-4" />
              <span className="text-[11px] font-mono-time font-bold group-hover:text-cyan-400">
                {settings.skipSeconds}
              </span>
            </button>
          </Tooltip>

          {/* Main Play/Pause Button */}
          <Tooltip content={isPlaying ? 'Pause' : 'Play'} shortcut="Space / K">
            <button
              type="button"
              onClick={onTogglePlay}
              aria-label={isPlaying ? 'Pause video' : 'Play video'}
              className="p-3 mx-1 rounded-2xl bg-cyan-500 hover:bg-cyan-400 text-black shadow-lg shadow-cyan-500/25 transition-all hover:scale-105 active:scale-95 flex items-center justify-center"
            >
              {isPlaying ? (
                <Pause className="w-5 h-5 fill-black stroke-black" />
              ) : (
                <Play className="w-5 h-5 fill-black stroke-black ml-0.5" />
              )}
            </button>
          </Tooltip>

          {/* Skip Forward 10s */}
          <Tooltip content={`Forward ${settings.skipSeconds}s`} shortcut="→">
            <button
              type="button"
              onClick={() => onSeekRelative(settings.skipSeconds)}
              aria-label={`Skip forward ${settings.skipSeconds} seconds`}
              className="p-2 rounded-xl text-gray-300 hover:text-cyan-400 hover:bg-white/10 transition-colors flex items-center gap-0.5 group"
            >
              <span className="text-[11px] font-mono-time font-bold group-hover:text-cyan-400">
                {settings.skipSeconds}
              </span>
              <RotateCw className="w-4 h-4" />
            </button>
          </Tooltip>

          {/* Next Video */}
          <Tooltip content="Next Video" shortcut="N">
            <button
              type="button"
              onClick={onNextVideo}
              aria-label="Next Video"
              className="p-2 rounded-xl text-gray-300 hover:text-white hover:bg-white/10 transition-colors"
            >
              <SkipForward className="w-4 h-4 fill-current" />
            </button>
          </Tooltip>

          {/* Volume Control */}
          <VolumeControl
            volume={volume}
            isMuted={isMuted}
            onVolumeChange={onVolumeChange}
            onToggleMute={onToggleMute}
            audioBoostEnabled={settings.audioBoost}
          />

          {/* Time Counter (Click to switch between total and remaining) */}
          <div
            onClick={() => {
              const next = !showRemainingTime;
              setShowRemainingTime(next);
              onUpdatePlayerSettings({ showRemainingTime: next });
            }}
            role="button"
            tabIndex={0}
            className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-mono-time font-semibold text-gray-300 hover:text-white hover:bg-white/5 cursor-pointer select-none transition-colors"
            title="Click to toggle remaining time"
          >
            <span className="text-white">{formattedCurrentTime}</span>
            <span className="text-gray-500">/</span>
            <span className={showRemainingTime ? 'text-cyan-300' : 'text-gray-400'}>
              {formattedDuration}
            </span>
          </div>
        </div>

        {/* Right Side: Speed, Subtitles, Bookmarks, PiP, Fullscreen, Settings */}
        <div className="flex items-center gap-1 sm:gap-1.5">
          {/* Quick Bookmark at Current Time Button */}
          {onQuickAddBookmark && (
            <Tooltip content={`Bookmark at current time (${formattedCurrentTime})`} shortcut="B">
              <button
                type="button"
                onClick={onQuickAddBookmark}
                aria-label="Add Bookmark at Current Time"
                className="p-2 rounded-xl text-gray-300 hover:text-cyan-400 hover:bg-white/10 transition-colors active:scale-90"
              >
                <BookmarkPlus className="w-4 h-4" />
              </button>
            </Tooltip>
          )}

          {/* Capture Screenshot Button */}
          {onTakeScreenshot && (
            <Tooltip content="Capture High-Res Screenshot" shortcut="Shift+S">
              <button
                type="button"
                onClick={onTakeScreenshot}
                aria-label="Capture Screenshot"
                className="p-2 rounded-xl text-gray-300 hover:text-cyan-400 hover:bg-white/10 transition-colors active:scale-90"
              >
                <Camera className="w-4 h-4" />
              </button>
            </Tooltip>
          )}

          {/* Bookmarks Drawer Toggle */}
          {onToggleBookmarks && (
            <Tooltip content="Open Bookmarks Panel" shortcut="Shift+M">
              <button
                type="button"
                onClick={onToggleBookmarks}
                aria-label="Bookmarks panel"
                className="relative p-2 rounded-xl text-gray-300 hover:text-cyan-400 hover:bg-white/10 transition-colors flex items-center gap-1"
              >
                <Bookmark className="w-4 h-4" />
                {currentVideoBookmarks.length > 0 && (
                  <span className="text-[10px] font-bold font-mono-time text-cyan-400">
                    {currentVideoBookmarks.length}
                  </span>
                )}
              </button>
            </Tooltip>
          )}

          {/* Loop toggle */}
          <Tooltip content={settings.loop ? 'Loop Enabled' : 'Loop Disabled'} shortcut="L">
            <button
              type="button"
              onClick={() => onUpdatePlayerSettings({ loop: !settings.loop })}
              aria-label="Toggle loop"
              className={`p-2 rounded-xl transition-colors ${
                settings.loop
                  ? 'text-cyan-400 bg-cyan-500/20'
                  : 'text-gray-300 hover:text-white hover:bg-white/10'
              }`}
            >
              <Repeat className="w-4 h-4" />
            </button>
          </Tooltip>

          {/* Audio Track Switcher (when multiple tracks exist) */}
          {audioTracks.length > 1 && onSelectAudioTrack && (
            <div className="relative">
              <Tooltip content="Audio Track">
                <button
                  type="button"
                  onClick={() => {
                    setShowAudioMenu(!showAudioMenu);
                    setShowSubMenu(false);
                    setShowSpeedMenu(false);
                  }}
                  aria-label="Audio tracks menu"
                  className={`p-2 rounded-xl transition-colors flex items-center gap-1 ${
                    showAudioMenu
                      ? 'text-cyan-400 bg-cyan-500/20 border border-cyan-500/40'
                      : 'text-gray-300 hover:text-white hover:bg-white/10'
                  }`}
                >
                  <AudioLines className="w-4 h-4" />
                </button>
              </Tooltip>

              {showAudioMenu && (
                <div className="absolute bottom-full right-0 mb-2 w-60 rounded-xl bg-[#0e121a]/95 border border-white/10 shadow-2xl p-1.5 backdrop-blur-md z-50">
                  <div className="px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-gray-400 border-b border-white/5 mb-1">
                    Audio Tracks
                  </div>
                  {audioTracks.map((track) => {
                    const isSelected = selectedAudioStreamIndex === track.index;
                    const codecLabel = formatAudioCodecLabel(track.audioCodecFamily, track.codecName);
                    const lang = track.language ? track.language.toUpperCase() : 'UND';
                    return (
                      <button
                        key={track.index}
                        type="button"
                        onClick={() => {
                          onSelectAudioTrack(track.index);
                          setShowAudioMenu(false);
                        }}
                        className={`w-full px-2.5 py-2 rounded-lg text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-cyan-500/20 text-cyan-200 font-semibold'
                            : 'text-gray-200 hover:bg-white/10'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="truncate">
                            {track.title || `${lang} • ${codecLabel}`}
                          </div>
                          <div className="text-[10px] text-gray-400 font-mono-time">
                            {lang} • {codecLabel}
                            {track.channels ? ` • ${track.channels}ch` : ''}
                          </div>
                        </div>
                        {isSelected && <Check className="w-3.5 h-3.5 text-cyan-400 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Subtitles Menu Button */}
          <div className="relative">
            <Tooltip content="Subtitles / Closed Captions" shortcut="C">
              <button
                type="button"
                onClick={() => {
                  setShowSubMenu(!showSubMenu);
                  setShowSpeedMenu(false);
                  setShowAudioMenu(false);
                }}
                aria-label="Subtitles menu"
                className={`p-2 rounded-xl transition-colors flex items-center gap-1 ${
                  subtitleSettings.enabled
                    ? 'text-cyan-400 bg-cyan-500/20 border border-cyan-500/40'
                    : 'text-gray-300 hover:text-white hover:bg-white/10'
                }`}
              >
                <Subtitles className="w-4 h-4" />
                <span className="text-[11px] font-bold uppercase hidden md:inline">CC</span>
              </button>
            </Tooltip>

            {/* Subtitle Menu Popover */}
            <SubtitleMenu
              isOpen={showSubMenu}
              onClose={() => setShowSubMenu(false)}
              tracks={currentVideo?.subtitleTracks || []}
              selectedTrackId={currentVideo?.selectedSubtitleTrackId}
              settings={subtitleSettings}
              onSelectTrack={onSelectSubtitleTrack}
              onAddCustomTrack={onAddCustomSubtitleTrack}
              onUpdateSettings={onUpdateSubtitleSettings}
            />
          </div>

          {/* Playback Speed Button */}
          <div className="relative">
            <Tooltip content="Playback Speed" shortcut="S">
              <button
                type="button"
                onClick={() => {
                  setShowSpeedMenu(!showSpeedMenu);
                  setShowSubMenu(false);
                  setShowAudioMenu(false);
                }}
                aria-label="Playback speed"
                className="px-2.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/15 text-gray-200 hover:text-white transition-colors flex items-center gap-1 text-xs font-mono-time font-bold border border-white/5"
              >
                <Gauge className="w-3.5 h-3.5 text-cyan-400" />
                <span>{playbackRate === 1 ? '1.0x' : `${playbackRate}x`}</span>
              </button>
            </Tooltip>

            {/* Playback Speed Popover */}
            <PlaybackSpeedMenu
              currentSpeed={playbackRate}
              isOpen={showSpeedMenu}
              onClose={() => setShowSpeedMenu(false)}
              onSelectSpeed={onSelectSpeed}
            />
          </div>

          {/* Picture in Picture */}
          <Tooltip content="Picture-in-Picture" shortcut="P">
            <button
              type="button"
              onClick={onTogglePip}
              aria-label="Toggle Picture in Picture"
              className="p-2 rounded-xl text-gray-300 hover:text-cyan-400 hover:bg-white/10 transition-colors"
            >
              <PictureInPicture className="w-4 h-4" />
            </button>
          </Tooltip>

          {/* Fullscreen */}
          <Tooltip content={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'} shortcut="F / Double Click">
            <button
              type="button"
              onClick={onToggleFullscreen}
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
              className="p-2 rounded-xl text-gray-300 hover:text-cyan-400 hover:bg-white/10 transition-colors"
            >
              {isFullscreen ? (
                <Minimize2 className="w-4 h-4" />
              ) : (
                <Maximize2 className="w-4 h-4" />
              )}
            </button>
          </Tooltip>
        </div>
      </div>
    </div>
  );
};
