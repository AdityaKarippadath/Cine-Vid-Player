import React, { useRef, useState, useCallback, useEffect } from 'react';
import { TimeTooltip } from './TimeTooltip';
import { VideoBookmark } from '../../types';
import { useTimelineThumbnail } from '../../hooks/useTimelineThumbnail';
import { calculateHoverTime } from '../../utils/thumbnailCache';

interface TimelineProps {
  currentTime: number;
  duration: number;
  bufferedPercent: number;
  onSeek: (time: number) => void;
  accentColor?: string;
  bookmarks?: VideoBookmark[];
  onSelectBookmark?: (bookmark: VideoBookmark) => void;
  videoId?: string;
  videoUrl?: string;
}

export const Timeline: React.FC<TimelineProps> = ({
  currentTime,
  duration,
  bufferedPercent,
  onSeek,
  accentColor = '#00F0FF',
  bookmarks = [],
  onSelectBookmark,
  videoId,
  videoUrl
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const hoverRafRef = useRef<number | null>(null);
  const pendingHoverRef = useRef<{ x: number; width: number; percent: number } | null>(null);

  const [isHovering, setIsHovering] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [timelineWidth, setTimelineWidth] = useState(0);
  const [hoverX, setHoverX] = useState(0);
  const [hoverPercent, setHoverPercent] = useState(0);
  const [dragPercent, setDragPercent] = useState(0);

  const playedPercent = duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;
  const currentPercent = isDragging ? dragPercent : playedPercent;

  // Keep timeline width in sync across window resizes, fullscreen toggles, and layout changes
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateWidth = () => {
      const rect = el.getBoundingClientRect();
      setTimelineWidth(rect.width);
    };

    updateWidth();

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (entry) {
          setTimelineWidth(entry.contentRect.width);
        }
      });
      observer.observe(el);
      return () => observer.disconnect();
    }

    window.addEventListener('resize', updateWidth);
    return () => window.removeEventListener('resize', updateWidth);
  }, []);

  // Cancel any pending rAF hover update on unmount
  useEffect(() => {
    return () => {
      if (hoverRafRef.current !== null) {
        cancelAnimationFrame(hoverRafRef.current);
        hoverRafRef.current = null;
      }
    };
  }, []);

  const getGeometryFromEvent = useCallback((e: MouseEvent | React.MouseEvent<HTMLDivElement>) => {
    const el = containerRef.current;
    if (!el) return { x: 0, width: 0, percent: 0 };
    const rect = el.getBoundingClientRect();
    const width = rect.width;
    const x = Math.min(width, Math.max(0, e.clientX - rect.left));
    const percent = width > 0 ? (x / width) * 100 : 0;
    return { x, width, percent };
  }, []);

  const scheduleHoverUpdate = useCallback((x: number, width: number, percent: number) => {
    pendingHoverRef.current = { x, width, percent };
    if (hoverRafRef.current !== null) return;

    hoverRafRef.current = requestAnimationFrame(() => {
      hoverRafRef.current = null;
      const latest = pendingHoverRef.current;
      if (!latest) return;
      setHoverX(latest.x);
      setHoverPercent(latest.percent);
      if (latest.width > 0) {
        setTimelineWidth(latest.width);
      }
    });
  }, []);

  const handleMouseEnter = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const { x, width, percent } = getGeometryFromEvent(e);
    setTimelineWidth(width);
    setHoverX(x);
    setHoverPercent(percent);
    setIsHovering(true);
  }, [getGeometryFromEvent]);

  const handleMouseLeave = useCallback(() => {
    if (hoverRafRef.current !== null) {
      cancelAnimationFrame(hoverRafRef.current);
      hoverRafRef.current = null;
    }
    pendingHoverRef.current = null;
    setIsHovering(false);
  }, []);

  const handleMouseMove = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const { x, width, percent } = getGeometryFromEvent(e);
    scheduleHoverUpdate(x, width, percent);
  }, [getGeometryFromEvent, scheduleHoverUpdate]);

  const handleMouseDown = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    const { x, width, percent } = getGeometryFromEvent(e);
    setIsDragging(true);
    setDragPercent(percent);
    setHoverX(x);
    setHoverPercent(percent);
    if (width > 0) {
      setTimelineWidth(width);
    }

    if (duration > 0) {
      onSeek((percent / 100) * duration);
    }
  }, [getGeometryFromEvent, duration, onSeek]);

  useEffect(() => {
    if (!isDragging) return;

    const handleGlobalMouseMove = (e: MouseEvent) => {
      const { x, width, percent } = getGeometryFromEvent(e);
      setDragPercent(percent);
      scheduleHoverUpdate(x, width, percent);
      if (duration > 0) {
        onSeek((percent / 100) * duration);
      }
    };

    const handleGlobalMouseUp = (e: MouseEvent) => {
      const { percent } = getGeometryFromEvent(e);
      setIsDragging(false);
      if (duration > 0) {
        onSeek((percent / 100) * duration);
      }
    };

    window.addEventListener('mousemove', handleGlobalMouseMove);
    window.addEventListener('mouseup', handleGlobalMouseUp);

    return () => {
      window.removeEventListener('mousemove', handleGlobalMouseMove);
      window.removeEventListener('mouseup', handleGlobalMouseUp);
    };
  }, [isDragging, getGeometryFromEvent, scheduleHoverUpdate, duration, onSeek]);

  const effectiveWidth = timelineWidth > 0 ? timelineWidth : 1;
  const hoverTime = calculateHoverTime(hoverX, effectiveWidth, duration);
  const previewActive = (isHovering || isDragging) && duration > 0;

  const {
    thumbnailUrl,
    isLoading: isLoadingThumbnail,
    hasError: hasThumbnailError,
    isExact: isExactThumbnail,
    isHoverCapable
  } = useTimelineThumbnail({
    videoId,
    videoUrl,
    duration,
    hoverTime,
    isActive: previewActive
  });

  // Find if hover is close to any bookmark (within ±2.0% of timeline or ±3.0s)
  const matchedBookmark = duration > 0
    ? bookmarks.find((bm) => {
        const bmPercent = (bm.timestamp / duration) * 100;
        return Math.abs(bmPercent - hoverPercent) < 2.0 || Math.abs(bm.timestamp - hoverTime) < 3.0;
      })
    : null;

  return (
    <div
      ref={containerRef}
      role="slider"
      aria-label="Video timeline seek bar"
      aria-valuemin={0}
      aria-valuemax={duration}
      aria-valuenow={currentTime}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          onSeek(Math.max(0, currentTime - 5));
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          onSeek(Math.min(duration, currentTime + 5));
        }
      }}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onMouseMove={handleMouseMove}
      onMouseDown={handleMouseDown}
      className="relative w-full py-2.5 cursor-pointer group flex items-center select-none"
    >
      {/* Floating Thumbnail Preview Popup (hidden on touch-only devices) */}
      {isHoverCapable && (
        <TimeTooltip
          time={hoverTime}
          mouseX={hoverX}
          timelineWidth={timelineWidth}
          visible={previewActive}
          duration={duration}
          matchedBookmark={matchedBookmark}
          thumbnailUrl={thumbnailUrl}
          isLoadingThumbnail={isLoadingThumbnail}
          hasThumbnailError={hasThumbnailError}
          isExactThumbnail={isExactThumbnail}
          showThumbnailFrame={Boolean(videoUrl)}
        />
      )}

      {/* Background Track */}
      <div className="relative w-full h-1 group-hover:h-2 transition-all duration-150 rounded-full bg-white/20 overflow-visible">
        {/* Buffered Progress */}
        <div
          className="absolute top-0 left-0 bottom-0 bg-white/30 transition-all duration-200 rounded-full"
          style={{ width: `${bufferedPercent}%` }}
        />

        {/* Hover ghost highlight */}
        {isHovering && isHoverCapable && (
          <div
            className="absolute top-0 left-0 bottom-0 bg-white/20 transition-all duration-75 pointer-events-none rounded-full"
            style={{ width: `${hoverPercent}%` }}
          />
        )}

        {/* Played Progress Bar */}
        <div
          className="absolute top-0 left-0 bottom-0 transition-[width] duration-75 rounded-full"
          style={{
            width: `${currentPercent}%`,
            background: `linear-gradient(90deg, #3B82F6 0%, ${accentColor} 100%)`
          }}
        />

        {/* Bookmark Visual Pins on Track */}
        {duration > 0 &&
          bookmarks.map((bm) => {
            const pinPercent = Math.min(100, Math.max(0, (bm.timestamp / duration) * 100));
            const pinColor = bm.color || '#00F0FF';
            return (
              <div
                key={bm.id}
                onClick={(e) => {
                  e.stopPropagation();
                  onSeek(bm.timestamp);
                  onSelectBookmark?.(bm);
                }}
                className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 z-20 w-2.5 h-2.5 group-hover:w-3.5 group-hover:h-3.5 rounded-full transition-all duration-150 cursor-pointer hover:scale-150 flex items-center justify-center"
                style={{
                  left: `${pinPercent}%`,
                  backgroundColor: pinColor,
                  boxShadow: `0 0 8px ${pinColor}, 0 1px 3px rgba(0,0,0,0.8)`
                }}
                title={`Bookmark: "${bm.label}"`}
              >
                <span className="w-1 h-1 rounded-full bg-black/60" />
              </div>
            );
          })}
      </div>

      {/* Scrubber Thumb */}
      <div
        className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-white shadow-lg pointer-events-none transition-transform duration-100 group-hover:scale-125 z-30"
        style={{
          left: `${currentPercent}%`,
          boxShadow: `0 0 10px ${accentColor}, 0 2px 4px rgba(0,0,0,0.6)`
        }}
      >
        <div
          className="w-1.5 h-1.5 rounded-full mx-auto my-1"
          style={{ backgroundColor: accentColor }}
        />
      </div>
    </div>
  );
};
