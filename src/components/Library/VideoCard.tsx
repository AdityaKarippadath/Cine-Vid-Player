import React, { useState } from 'react';
import {
  Play,
  Heart,
  MoreVertical,
  Check,
  Film,
  AlertTriangle,
  Clock,
  HardDrive
} from 'lucide-react';
import {
  LibraryVideoRecord,
  PlaybackHistoryRecord,
  PosterAspectRatio,
  ArtworkPreference
} from '../../shared/types';
import {
  formatFileSize,
  getPreferredArtwork,
  getResolutionBadge
} from '../../utils/smartPlaylists';
import { formatTime } from '../../utils/formatTime';

interface VideoCardProps {
  video: LibraryVideoRecord;
  history?: PlaybackHistoryRecord;
  viewMode: 'grid' | 'list';
  aspectRatio?: PosterAspectRatio;
  artworkPreference?: ArtworkPreference;
  showWatchedDate?: boolean;
  onPlay: (video: LibraryVideoRecord, resume?: boolean) => void;
  onToggleFavorite: (videoId: string) => void;
  onOpenContextMenu: (e: React.MouseEvent, video: LibraryVideoRecord) => void;
  onOpenMore?: (anchorRect: DOMRect, video: LibraryVideoRecord) => void;
}

function formatRelativeDate(timestamp?: number | null): string {
  if (!timestamp) return '';
  const diff = Date.now() - timestamp;
  const mins = Math.floor(diff / 60_000);
  if (mins < 2) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export const VideoCard: React.FC<VideoCardProps> = ({
  video,
  history,
  viewMode,
  aspectRatio = 'landscape',
  artworkPreference = 'generated',
  showWatchedDate = false,
  onPlay,
  onToggleFavorite,
  onOpenContextMenu,
  onOpenMore
}) => {
  const [imgFailed, setImgFailed] = useState(false);

  const safePref: 'generated' | 'external' =
    artworkPreference === 'external' ? 'external' : 'generated';
  const artworkUrl = !imgFailed ? getPreferredArtwork(video, safePref) : null;
  const resolutionBadge = getResolutionBadge(video.width, video.height);
  const effectiveDuration = video.duration || history?.duration || 0;
  const progressPercent =
    history && effectiveDuration > 0 && history.completionStatus === 'in-progress'
      ? Math.min(99, Math.max(2, Math.round((history.playbackPosition / effectiveDuration) * 100)))
      : 0;
  const hasResume = Boolean(
    !video.isWatched && history && history.completionStatus === 'in-progress' && history.playbackPosition >= 2
  );

  const dateLabel = showWatchedDate
    ? formatRelativeDate(video.lastPlayed || history?.lastUpdated)
    : formatRelativeDate(video.dateAdded);

  const handleMoreClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (onOpenMore) {
      onOpenMore(e.currentTarget.getBoundingClientRect(), video);
    } else {
      onOpenContextMenu(e, video);
    }
  };

  if (viewMode === 'list') {
    return (
      <div
        role="button"
        tabIndex={0}
        onClick={() => onPlay(video, hasResume)}
        onContextMenu={(e) => onOpenContextMenu(e, video)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onPlay(video, hasResume);
          }
        }}
        className="group flex items-center gap-4 p-2.5 rounded-xl bg-[#101114] hover:bg-[#181a20] border border-white/5 hover:border-cyan-500/30 transition-all cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
      >
        {/* Thumbnail */}
        <div className="relative w-32 h-[72px] shrink-0 rounded-lg overflow-hidden bg-[#181a20] border border-white/5">
          {artworkUrl ? (
            <img
              src={artworkUrl}
              alt={video.title}
              loading="lazy"
              onError={() => setImgFailed(true)}
              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
            />
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-[#141720] to-[#0b0c10] text-gray-500">
              <Film className="w-6 h-6 opacity-60" />
            </div>
          )}

          {/* Hover Play Icon */}
          <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
            <div className="w-8 h-8 rounded-full bg-cyan-400 text-black flex items-center justify-center shadow-lg">
              <Play className="w-4 h-4 fill-black ml-0.5" />
            </div>
          </div>

          {/* Progress Bar */}
          {progressPercent > 0 && (
            <div className="absolute bottom-0 inset-x-0 h-1 bg-white/20">
              <div
                className="h-full bg-cyan-400"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          )}

          {video.isMissing && (
            <div className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-red-600/90 text-[10px] font-bold text-white flex items-center gap-1">
              <AlertTriangle className="w-2.5 h-2.5" />
              Missing
            </div>
          )}
        </div>

        {/* Title & Metadata */}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <h4 className="text-sm font-semibold text-white truncate group-hover:text-cyan-300 transition-colors">
              {video.title}
            </h4>
            {video.year && (
              <span className="text-xs text-gray-400 font-mono-time shrink-0">{video.year}</span>
            )}
            {video.isWatched && (
              <span
                title="Watched"
                className="w-4 h-4 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0"
              >
                <Check className="w-2.5 h-2.5 stroke-[3]" />
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-1 text-xs text-gray-400">
            <span className="font-mono-time uppercase text-gray-300">{video.containerFormat}</span>
            {resolutionBadge && (
              <span className="font-mono-time font-semibold text-cyan-400">{resolutionBadge}</span>
            )}
            {effectiveDuration > 0 && (
              <span className="flex items-center gap-1 font-mono-time">
                <Clock className="w-3 h-3 text-gray-500" />
                {formatTime(effectiveDuration, effectiveDuration >= 3600)}
              </span>
            )}
            {video.fileSize > 0 && (
              <span className="hidden sm:flex items-center gap-1 font-mono-time">
                <HardDrive className="w-3 h-3 text-gray-500" />
                {formatFileSize(video.fileSize)}
              </span>
            )}
            {dateLabel && <span className="hidden md:inline text-gray-500">{dateLabel}</span>}
          </div>
          {hasResume && history && (
            <div className="text-[11px] text-cyan-400/90 font-mono-time mt-0.5">
              Resume at {formatTime(history.playbackPosition, effectiveDuration >= 3600)} ({progressPercent}%)
            </div>
          )}
        </div>

        {/* Actions */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            aria-label={video.isFavorite ? 'Remove from favorites' : 'Add to favorites'}
            onClick={(e) => {
              e.stopPropagation();
              onToggleFavorite(video.id);
            }}
            className={`p-2 rounded-lg transition-colors ${
              video.isFavorite
                ? 'text-rose-400 bg-rose-500/10 hover:bg-rose-500/20'
                : 'text-gray-400 hover:text-white hover:bg-white/10'
            }`}
          >
            <Heart className={`w-4 h-4 ${video.isFavorite ? 'fill-rose-400' : ''}`} />
          </button>
          <button
            type="button"
            aria-label="More options"
            onClick={handleMoreClick}
            className="p-2 rounded-lg text-gray-400 hover:text-white hover:bg-white/10 transition-colors"
          >
            <MoreVertical className="w-4 h-4" />
          </button>
        </div>
      </div>
    );
  }

  // GRID VIEW CARD
  const aspectClass = aspectRatio === 'poster' ? 'aspect-[2/3]' : 'aspect-video';

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onPlay(video, hasResume)}
      onContextMenu={(e) => onOpenContextMenu(e, video)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onPlay(video, hasResume);
        }
      }}
      className="group flex flex-col rounded-xl overflow-hidden bg-[#101114] border border-white/5 hover:border-cyan-500/40 hover:bg-[#14161c] transition-all duration-200 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
    >
      {/* Artwork container */}
      <div className={`relative w-full ${aspectClass} overflow-hidden bg-[#181a20]`}>
        {artworkUrl ? (
          <img
            src={artworkUrl}
            alt={video.title}
            loading="lazy"
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center gap-2 bg-gradient-to-br from-[#161923] via-[#101218] to-[#08090c] p-4 text-center">
            <Film className="w-9 h-9 text-cyan-500/40" />
            <span className="text-[11px] font-medium text-gray-400 line-clamp-2">{video.title}</span>
          </div>
        )}

        {/* Top gradient scrim for legibility */}
        <div className="absolute inset-x-0 top-0 h-12 bg-gradient-to-b from-black/70 to-transparent pointer-events-none" />

        {/* Top-left: Resolution or Missing indicator */}
        <div className="absolute top-2 left-2 flex items-center gap-1.5">
          {video.isMissing ? (
            <span className="px-1.5 py-0.5 rounded bg-red-600/90 text-[10px] font-bold text-white flex items-center gap-1">
              <AlertTriangle className="w-2.5 h-2.5" />
              Missing
            </span>
          ) : (
            resolutionBadge && (
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] font-mono-time font-bold tracking-wide backdrop-blur-sm ${
                  resolutionBadge === '4K'
                    ? 'bg-cyan-400 text-black'
                    : 'bg-black/70 text-cyan-300 border border-white/10'
                }`}
              >
                {resolutionBadge}
              </span>
            )
          )}
        </div>

        {/* Top-right: Watched checkmark or Favorite indicator */}
        <div className="absolute top-2 right-2 flex items-center gap-1.5">
          {video.isFavorite && (
            <span
              title="Favorite"
              className="w-6 h-6 rounded-full bg-black/70 backdrop-blur-sm flex items-center justify-center text-rose-400"
            >
              <Heart className="w-3.5 h-3.5 fill-rose-400" />
            </span>
          )}
          {video.isWatched && (
            <span
              title="Watched"
              className="w-6 h-6 rounded-full bg-emerald-500/90 text-black flex items-center justify-center shadow"
            >
              <Check className="w-3.5 h-3.5 stroke-[3]" />
            </span>
          )}
        </div>

        {/* Bottom-right duration timestamp */}
        {effectiveDuration > 0 && (
          <div className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-mono-time font-semibold text-white backdrop-blur-sm">
            {formatTime(effectiveDuration, effectiveDuration >= 3600)}
          </div>
        )}

        {/* Hover action overlay */}
        <div className="absolute inset-0 bg-black/55 opacity-0 group-hover:opacity-100 transition-opacity duration-200 flex flex-col justify-between p-2.5">
          <div className="flex justify-end gap-1">
            <button
              type="button"
              aria-label={video.isFavorite ? 'Remove from favorites' : 'Add to favorites'}
              onClick={(e) => {
                e.stopPropagation();
                onToggleFavorite(video.id);
              }}
              className={`w-7 h-7 rounded-lg backdrop-blur-md flex items-center justify-center transition-colors ${
                video.isFavorite
                  ? 'bg-rose-500/90 text-white'
                  : 'bg-black/70 text-gray-200 hover:text-white hover:bg-black'
              }`}
            >
              <Heart className={`w-3.5 h-3.5 ${video.isFavorite ? 'fill-white' : ''}`} />
            </button>
            <button
              type="button"
              aria-label="More options"
              onClick={handleMoreClick}
              className="w-7 h-7 rounded-lg bg-black/70 hover:bg-black backdrop-blur-md text-gray-200 hover:text-white flex items-center justify-center transition-colors"
            >
              <MoreVertical className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center justify-center">
            <div className="w-11 h-11 rounded-full bg-cyan-400 text-black flex items-center justify-center shadow-xl shadow-cyan-500/25 transform scale-90 group-hover:scale-100 transition-transform">
              <Play className="w-5 h-5 fill-black ml-0.5" />
            </div>
          </div>

          <div className="text-[10px] font-mono-time text-gray-200 truncate">
            {hasResume && history
              ? `Resume ${formatTime(history.playbackPosition, effectiveDuration >= 3600)}`
              : video.containerFormat}
          </div>
        </div>

        {/* Bottom Watched Progress Indicator */}
        {progressPercent > 0 && (
          <div className="absolute bottom-0 inset-x-0 h-1 bg-white/20">
            <div
              className="h-full bg-cyan-400 transition-all"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        )}
      </div>

      {/* Card Footer Meta */}
      <div className="p-3 flex flex-col gap-1">
        <h4 className="text-[13px] font-semibold text-white truncate group-hover:text-cyan-300 transition-colors leading-snug">
          {video.title}
        </h4>
        <div className="flex items-center justify-between gap-2 text-[11px] text-gray-400">
          <div className="flex items-center gap-1.5 min-w-0 truncate">
            {video.year && <span className="font-mono-time">{video.year}</span>}
            {video.year && <span className="text-gray-600">•</span>}
            <span className="font-mono-time uppercase text-gray-300">{video.containerFormat}</span>
            {video.rating ? (
              <>
                <span className="text-gray-600">•</span>
                <span className="text-amber-400 font-mono-time">{video.rating.toFixed(1)}</span>
              </>
            ) : null}
          </div>
          {dateLabel && (
            <span className="text-[10px] text-gray-500 shrink-0 whitespace-nowrap">{dateLabel}</span>
          )}
        </div>
      </div>
    </div>
  );
};
