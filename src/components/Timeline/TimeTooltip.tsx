import React from 'react';
import { Bookmark, Film, Loader2 } from 'lucide-react';
import { VideoBookmark } from '../../types';
import {
  THUMBNAIL_PREVIEW_WIDTH,
  THUMBNAIL_PREVIEW_HEIGHT,
  calculatePreviewPosition,
  formatPreviewTimestamp
} from '../../utils/thumbnailCache';

interface TimeTooltipProps {
  time: number;
  mouseX: number; // pixel offset relative to timeline left edge
  timelineWidth: number; // pixel width of timeline container
  visible: boolean;
  duration: number;
  matchedBookmark?: VideoBookmark | null;
  thumbnailUrl?: string | null;
  isLoadingThumbnail?: boolean;
  hasThumbnailError?: boolean;
  isExactThumbnail?: boolean;
  showThumbnailFrame?: boolean;
}

export const TimeTooltip: React.FC<TimeTooltipProps> = ({
  time,
  mouseX,
  timelineWidth,
  visible,
  duration,
  matchedBookmark,
  thumbnailUrl = null,
  isLoadingThumbnail = false,
  hasThumbnailError = false,
  isExactThumbnail = false,
  showThumbnailFrame = true
}) => {
  const formattedTime = formatPreviewTimestamp(time);
  const canShowFrame = showThumbnailFrame && duration > 0;
  const previewWidth = canShowFrame ? THUMBNAIL_PREVIEW_WIDTH : 88;
  const { cardLeftPx, caretOffsetPx } = calculatePreviewPosition(
    mouseX,
    timelineWidth,
    previewWidth,
    0
  );

  return (
    <div
      data-testid="timeline-hover-preview"
      data-visible={visible ? 'true' : 'false'}
      data-exact={isExactThumbnail ? 'true' : 'false'}
      aria-hidden={!visible}
      className={`absolute bottom-full mb-3 pointer-events-none z-40 transition-all duration-150 ease-out will-change-transform ${
        visible
          ? 'opacity-100 translate-y-0 scale-100'
          : 'opacity-0 translate-y-1.5 scale-95'
      }`}
      style={{
        left: `${cardLeftPx}px`,
        width: canShowFrame ? `${THUMBNAIL_PREVIEW_WIDTH}px` : undefined
      }}
    >
      <div className="rounded-xl bg-[#0d0f14]/92 border border-white/15 shadow-[0_14px_38px_rgba(0,0,0,0.82)] backdrop-blur-md overflow-hidden flex flex-col items-center">
        {/* Thumbnail Frame Viewport (180 × 101) */}
        {canShowFrame && (
          <div
            data-testid="timeline-thumbnail-frame"
            className="relative bg-[#050505] flex items-center justify-center overflow-hidden border-b border-white/10"
            style={{ width: `${THUMBNAIL_PREVIEW_WIDTH}px`, height: `${THUMBNAIL_PREVIEW_HEIGHT}px` }}
          >
            {thumbnailUrl ? (
              <img
                src={thumbnailUrl}
                alt={`Preview frame at ${formattedTime}`}
                draggable={false}
                className={`w-full h-full object-contain transition-opacity duration-150 ${
                  isExactThumbnail ? 'opacity-100' : 'opacity-90'
                }`}
              />
            ) : !isLoadingThumbnail || hasThumbnailError ? (
              <div
                data-testid="timeline-thumbnail-fallback"
                className="flex flex-col items-center justify-center gap-1.5 text-gray-400 px-3 text-center"
              >
                <Film className="w-5 h-5 text-white/35" />
                <span className="text-[10px] font-medium text-gray-400 tracking-wide">
                  {hasThumbnailError ? 'Preview unavailable' : 'Loading preview'}
                </span>
              </div>
            ) : null}

            {/* Loading indicator: full center spinner when no cached frame, corner spinner when showing nearest frame */}
            {isLoadingThumbnail && !thumbnailUrl && (
              <div
                data-testid="timeline-thumbnail-loading"
                className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-[#050505]/75"
              >
                <Loader2 className="w-4 h-4 text-cyan-400 animate-spin" />
                <span className="text-[10px] font-medium text-gray-300 tracking-wide">
                  Loading frame…
                </span>
              </div>
            )}

            {isLoadingThumbnail && thumbnailUrl && (
              <div
                data-testid="timeline-thumbnail-refining"
                className="absolute top-1.5 right-1.5 p-1 rounded-md bg-black/70 border border-white/10 backdrop-blur-xs"
              >
                <Loader2 className="w-3 h-3 text-cyan-400 animate-spin" />
              </div>
            )}

            {/* Subtle top-left height guard sheen */}
            <div className="pointer-events-none absolute inset-0 ring-1 ring-inset ring-white/5" />
          </div>
        )}

        {/* Timestamp & Bookmark Footer */}
        <div className="w-full px-2.5 py-1.5 flex flex-col items-center justify-center gap-0.5 bg-[#0d0f14]/95">
          <div className="flex items-center gap-1.5 text-white font-mono-time text-xs font-semibold tracking-wider leading-none">
            {matchedBookmark && (
              <Bookmark
                className="w-3 h-3 flex-shrink-0"
                style={{
                  color: matchedBookmark.color || '#00F0FF',
                  fill: matchedBookmark.color || '#00F0FF'
                }}
              />
            )}
            <span data-testid="timeline-hover-timestamp">{formattedTime}</span>
          </div>
          {matchedBookmark && (
            <span className="text-[10px] text-cyan-300 font-sans font-medium max-w-[162px] truncate leading-tight mt-0.5">
              {matchedBookmark.label}
            </span>
          )}
        </div>
      </div>

      {/* Pointer Caret tracking exact cursor position even when card clamps at edges */}
      <div
        className="absolute -bottom-1 w-2 h-2 bg-[#0d0f14] border-r border-b border-white/15 rotate-45 -translate-x-1/2"
        style={{ left: `${caretOffsetPx}px` }}
      />
    </div>
  );
};
