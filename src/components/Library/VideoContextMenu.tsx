import React, { useEffect, useRef, useState } from 'react';
import {
  Play,
  RotateCcw,
  ListPlus,
  Heart,
  CheckCircle2,
  Circle,
  Info,
  Trash2,
  FolderOpen,
  ChevronRight
} from 'lucide-react';
import {
  LibraryPlaylistRecord,
  LibraryVideoRecord,
  PlaybackHistoryRecord
} from '../../shared/types';
import { isElectron } from '../../services/electronService';

interface VideoContextMenuProps {
  video: LibraryVideoRecord | null;
  position: { x: number; y: number } | null;
  history?: PlaybackHistoryRecord;
  manualPlaylists: LibraryPlaylistRecord[];
  onClose: () => void;
  onPlay: (video: LibraryVideoRecord, resume: boolean) => void;
  onAddToPlaylist: (playlistId: string, videoId: string) => void;
  onToggleFavorite: (videoId: string) => void;
  onSetWatched: (videoId: string, watched: boolean) => void;
  onEditMetadata: (video: LibraryVideoRecord) => void;
  onDeleteVideo: (videoId: string) => void;
  onRevealInFolder: (filePath: string) => void;
  onRemoveHistory?: (videoId: string) => void;
}

export const VideoContextMenu: React.FC<VideoContextMenuProps> = ({
  video,
  position,
  history,
  manualPlaylists,
  onClose,
  onPlay,
  onAddToPlaylist,
  onToggleFavorite,
  onSetWatched,
  onEditMetadata,
  onDeleteVideo,
  onRevealInFolder,
  onRemoveHistory
}) => {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [showPlaylistSub, setShowPlaylistSub] = useState(false);

  useEffect(() => {
    setShowPlaylistSub(false);
  }, [video?.id, position]);

  useEffect(() => {
    if (!video || !position) return;

    const handlePointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKey);
    };
  }, [video, position, onClose]);

  if (!video || !position) return null;

  // Keep menu inside viewport bounds
  const menuWidth = 230;
  const menuHeight = 360;
  const maxX = typeof window !== 'undefined' ? window.innerWidth - menuWidth - 12 : position.x;
  const maxY = typeof window !== 'undefined' ? window.innerHeight - menuHeight - 12 : position.y;
  const left = Math.max(8, Math.min(position.x, maxX));
  const top = Math.max(8, Math.min(position.y, maxY));

  const hasResume = Boolean(
    !video.isWatched && history && history.completionStatus === 'in-progress' && history.playbackPosition >= 2
  );
  const canReveal = isElectron() && !video.isSample && !video.filePath.startsWith('http');

  const itemClass =
    'w-full flex items-center gap-2.5 px-3 py-2 text-left text-xs text-gray-200 hover:bg-white/10 hover:text-white rounded-lg transition-colors';

  return (
    <div
      ref={menuRef}
      role="menu"
      style={{ left, top }}
      className="fixed z-50 w-[230px] rounded-xl bg-[#14161c]/98 backdrop-blur-xl border border-white/10 shadow-2xl p-1.5"
    >
      <div className="px-3 py-1.5 mb-1 border-b border-white/5">
        <div className="text-[11px] font-semibold text-white truncate">{video.title}</div>
      </div>

      {hasResume ? (
        <>
          <button
            type="button"
            role="menuitem"
            className={itemClass}
            onClick={() => {
              onPlay(video, true);
              onClose();
            }}
          >
            <Play className="w-3.5 h-3.5 text-cyan-400" />
            <span>Resume Playback</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className={itemClass}
            onClick={() => {
              onPlay(video, false);
              onClose();
            }}
          >
            <RotateCcw className="w-3.5 h-3.5 text-gray-400" />
            <span>Play from Beginning</span>
          </button>
        </>
      ) : (
        <button
          type="button"
          role="menuitem"
          className={itemClass}
          onClick={() => {
            onPlay(video, false);
            onClose();
          }}
        >
          <Play className="w-3.5 h-3.5 text-cyan-400" />
          <span>Play</span>
        </button>
      )}

      {/* Add to playlist */}
      <div className="relative">
        <button
          type="button"
          role="menuitem"
          className={`${itemClass} justify-between`}
          onClick={() => setShowPlaylistSub((s) => !s)}
        >
          <span className="flex items-center gap-2.5">
            <ListPlus className="w-3.5 h-3.5 text-gray-400" />
            <span>Add to Playlist</span>
          </span>
          <ChevronRight className={`w-3.5 h-3.5 text-gray-500 transition-transform ${showPlaylistSub ? 'rotate-90' : ''}`} />
        </button>
        {showPlaylistSub && (
          <div className="mt-0.5 ml-3 pl-2 border-l border-white/10 space-y-0.5 max-h-36 overflow-y-auto">
            {manualPlaylists.length === 0 ? (
              <div className="px-2 py-1.5 text-[11px] text-gray-500">
                No manual playlists yet
              </div>
            ) : (
              manualPlaylists.map((pl) => (
                <button
                  key={pl.id}
                  type="button"
                  onClick={() => {
                    onAddToPlaylist(pl.id, video.id);
                    onClose();
                  }}
                  className="w-full text-left px-2 py-1.5 text-[11px] text-gray-300 hover:text-cyan-300 hover:bg-white/5 rounded-md truncate"
                >
                  {pl.name}
                </button>
              ))
            )}
          </div>
        )}
      </div>

      <button
        type="button"
        role="menuitem"
        className={itemClass}
        onClick={() => {
          onToggleFavorite(video.id);
          onClose();
        }}
      >
        <Heart className={`w-3.5 h-3.5 ${video.isFavorite ? 'text-rose-400 fill-rose-400' : 'text-gray-400'}`} />
        <span>{video.isFavorite ? 'Remove from Favorites' : 'Add to Favorites'}</span>
      </button>

      <button
        type="button"
        role="menuitem"
        className={itemClass}
        onClick={() => {
          onSetWatched(video.id, !video.isWatched);
          onClose();
        }}
      >
        {video.isWatched ? (
          <>
            <Circle className="w-3.5 h-3.5 text-gray-400" />
            <span>Mark as Unwatched</span>
          </>
        ) : (
          <>
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
            <span>Mark as Watched</span>
          </>
        )}
      </button>

      {history && onRemoveHistory && (
        <button
          type="button"
          role="menuitem"
          className={itemClass}
          onClick={() => {
            onRemoveHistory(video.id);
            onClose();
          }}
        >
          <RotateCcw className="w-3.5 h-3.5 text-gray-400" />
          <span>Remove from History</span>
        </button>
      )}

      <div className="my-1 border-t border-white/5" />

      <button
        type="button"
        role="menuitem"
        className={itemClass}
        onClick={() => {
          onEditMetadata(video);
          onClose();
        }}
      >
        <Info className="w-3.5 h-3.5 text-gray-400" />
        <span>View Info / Edit Metadata</span>
      </button>

      {canReveal && (
        <button
          type="button"
          role="menuitem"
          className={itemClass}
          onClick={() => {
            onRevealInFolder(video.filePath);
            onClose();
          }}
        >
          <FolderOpen className="w-3.5 h-3.5 text-gray-400" />
          <span>Open Containing Folder</span>
        </button>
      )}

      <div className="my-1 border-t border-white/5" />

      <button
        type="button"
        role="menuitem"
        className="w-full flex items-center gap-2.5 px-3 py-2 text-left text-xs text-red-400 hover:bg-red-500/15 hover:text-red-300 rounded-lg transition-colors"
        onClick={() => {
          onDeleteVideo(video.id);
          onClose();
        }}
      >
        <Trash2 className="w-3.5 h-3.5" />
        <span>Remove from Library</span>
      </button>
    </div>
  );
};
