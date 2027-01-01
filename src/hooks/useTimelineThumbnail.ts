import { useEffect, useRef, useState, useCallback } from 'react';
import { VideoThumbnailExtractor } from '../services/thumbnailExtractor';

interface UseTimelineThumbnailOptions {
  videoId?: string;
  videoUrl?: string;
  duration: number;
  hoverTime: number;
  isActive: boolean;
}

export interface TimelineThumbnailState {
  thumbnailUrl: string | null;
  isLoading: boolean;
  hasError: boolean;
  isExact: boolean;
  isHoverCapable: boolean;
}

const EXTRACT_DEBOUNCE_MS = 55;

function detectHoverCapable(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return true;
  }
  return window.matchMedia('(hover: hover) and (pointer: fine)').matches;
}

export function useTimelineThumbnail({
  videoId,
  videoUrl,
  duration,
  hoverTime,
  isActive
}: UseTimelineThumbnailOptions): TimelineThumbnailState {
  const extractorRef = useRef<VideoThumbnailExtractor | null>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastRequestedBucketRef = useRef<string | null>(null);

  const [isHoverCapable, setIsHoverCapable] = useState<boolean>(detectHoverCapable);
  const [state, setState] = useState<{
    thumbnailUrl: string | null;
    isLoading: boolean;
    hasError: boolean;
    isExact: boolean;
  }>({
    thumbnailUrl: null,
    isLoading: false,
    hasError: false,
    isExact: false
  });

  // Track pointer hover capability (hides preview on touch-only devices)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(hover: hover) and (pointer: fine)');
    const onChange = (event: MediaQueryListEvent) => setIsHoverCapable(event.matches);
    setIsHoverCapable(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Create and dispose extractor once per component lifecycle
  useEffect(() => {
    const extractor = new VideoThumbnailExtractor();
    extractorRef.current = extractor;
    return () => {
      if (debounceTimerRef.current !== null) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      extractor.dispose();
      extractorRef.current = null;
    };
  }, []);

  const videoKey = videoId || videoUrl || '';

  // Keep extractor bound to active media source and clean up on video switch
  useEffect(() => {
    lastRequestedBucketRef.current = null;
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }

    if (!isHoverCapable || !videoKey || !videoUrl) {
      extractorRef.current?.setSource(null, null);
      setState({
        thumbnailUrl: null,
        isLoading: false,
        hasError: false,
        isExact: false
      });
      return;
    }

    extractorRef.current?.setSource(videoKey, videoUrl);
    setState({
      thumbnailUrl: null,
      isLoading: false,
      hasError: false,
      isExact: false
    });
  }, [videoKey, videoUrl, isHoverCapable]);

  const cancelPending = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    lastRequestedBucketRef.current = null;
    extractorRef.current?.cancelQueued();
  }, []);

  // Drive frame lookups and debounced extraction when hovering
  useEffect(() => {
    if (!isActive || !isHoverCapable || !videoKey || !videoUrl || !Number.isFinite(duration) || duration <= 0) {
      cancelPending();
      return;
    }

    const extractor = extractorRef.current;
    if (!extractor) return;

    const { entry, isExact, bucketTime } = extractor.getBestCachedThumbnail(
      videoKey,
      hoverTime,
      duration
    );

    if (isExact && entry) {
      if (debounceTimerRef.current !== null) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      lastRequestedBucketRef.current = `${videoKey}::${bucketTime.toFixed(2)}`;
      setState((prev) =>
        prev.thumbnailUrl === entry.url && !prev.isLoading && !prev.hasError && prev.isExact
          ? prev
          : {
              thumbnailUrl: entry.url,
              isLoading: false,
              hasError: false,
              isExact: true
            }
      );
      return;
    }

    // Show nearest cached frame immediately while the exact frame extracts
    setState((prev) => {
      const nextUrl = entry?.url ?? null;
      if (prev.thumbnailUrl === nextUrl && prev.isLoading && !prev.hasError && !prev.isExact) {
        return prev;
      }
      return {
        thumbnailUrl: nextUrl,
        isLoading: true,
        hasError: false,
        isExact: false
      };
    });

    const bucketKey = `${videoKey}::${bucketTime.toFixed(2)}`;
    if (lastRequestedBucketRef.current === bucketKey) {
      return;
    }

    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
    }

    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      lastRequestedBucketRef.current = bucketKey;

      extractor.requestThumbnail(videoKey, videoUrl, hoverTime, duration).then((result) => {
        // Ignore stale completions after user moved to a different bucket
        if (lastRequestedBucketRef.current !== bucketKey) {
          return;
        }

        if (result.status === 'ready' && result.url) {
          setState({
            thumbnailUrl: result.url,
            isLoading: false,
            hasError: false,
            isExact: true
          });
        } else if (result.status === 'error') {
          setState((prev) => ({
            thumbnailUrl: prev.thumbnailUrl,
            isLoading: false,
            hasError: !prev.thumbnailUrl,
            isExact: false
          }));
        }
      });
    }, EXTRACT_DEBOUNCE_MS);
  }, [isActive, isHoverCapable, videoKey, videoUrl, duration, hoverTime, cancelPending]);

  return {
    ...state,
    isHoverCapable
  };
}
