import React, { useMemo, useState } from 'react';
import {
  Play,
  Shuffle,
  Plus,
  Sparkles,
  ListVideo,
  Pencil,
  Trash2,
  GripVertical,
  X,
  ArrowLeft
} from 'lucide-react';
import {
  LibraryPlaylistRecord,
  LibrarySettings,
  LibraryVideoRecord,
  PlaybackHistoryRecord,
  PlaylistVideoJoinRecord,
  SmartPlaylistRules
} from '../../shared/types';
import { evaluateSmartPlaylist, parseSmartPlaylistRules } from '../../utils/smartPlaylists';
import { VideoCard } from './VideoCard';
import { SmartPlaylistBuilderModal } from './SmartPlaylistBuilderModal';

interface PlaylistsViewProps {
  playlists: LibraryPlaylistRecord[];
  playlistVideos: PlaylistVideoJoinRecord[];
  videos: LibraryVideoRecord[];
  playbackHistory: PlaybackHistoryRecord[];
  historyMap: Map<string, PlaybackHistoryRecord>;
  settings: LibrarySettings;
  onPlayQueue: (queue: LibraryVideoRecord[], shuffle: boolean, startVideo?: LibraryVideoRecord) => void;
  onToggleFavorite: (videoId: string) => void;
  onOpenContextMenu: (e: React.MouseEvent, video: LibraryVideoRecord) => void;
  onOpenMore: (rect: DOMRect, video: LibraryVideoRecord) => void;
  onCreatePlaylist: (
    playlist: Omit<LibraryPlaylistRecord, 'id' | 'dateCreated' | 'dateUpdated'>
  ) => Promise<LibraryPlaylistRecord>;
  onUpdatePlaylist: (
    id: string,
    updates: Partial<Pick<LibraryPlaylistRecord, 'name' | 'description' | 'rulesJson'>>
  ) => Promise<unknown>;
  onDeletePlaylist: (id: string) => Promise<void>;
  onAddToPlaylist: (playlistId: string, videoIds: string[]) => Promise<unknown>;
  onRemoveFromPlaylist: (playlistId: string, videoId: string) => Promise<void>;
  onReorderPlaylist: (playlistId: string, orderedVideoIds: string[]) => Promise<void>;
}

export const PlaylistsView: React.FC<PlaylistsViewProps> = ({
  playlists,
  playlistVideos,
  videos,
  playbackHistory,
  historyMap,
  settings,
  onPlayQueue,
  onToggleFavorite,
  onOpenContextMenu,
  onOpenMore,
  onCreatePlaylist,
  onUpdatePlaylist,
  onDeletePlaylist,
  onAddToPlaylist,
  onRemoveFromPlaylist,
  onReorderPlaylist
}) => {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [newManualName, setNewManualName] = useState('');
  const [showNewManualInput, setShowNewManualInput] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const [builderOpen, setBuilderOpen] = useState(false);
  const [editingSmart, setEditingSmart] = useState<LibraryPlaylistRecord | null>(null);
  const [dragVideoId, setDragVideoId] = useState<string | null>(null);
  const [addVideoId, setAddVideoId] = useState('');

  const videoMap = useMemo(() => {
    const m = new Map<string, LibraryVideoRecord>();
    for (const v of videos) m.set(v.id, v);
    return m;
  }, [videos]);

  const builtIns = useMemo(
    () => playlists.filter((p) => p.playlistType === 'smart-builtin'),
    [playlists]
  );
  const customs = useMemo(
    () => playlists.filter((p) => p.playlistType === 'smart-custom'),
    [playlists]
  );
  const manuals = useMemo(
    () => playlists.filter((p) => p.playlistType === 'manual'),
    [playlists]
  );

  const resolvePlaylistVideos = (pl: LibraryPlaylistRecord): LibraryVideoRecord[] => {
    if (pl.playlistType === 'manual') {
      return playlistVideos
        .filter((pv) => pv.playlistId === pl.id)
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((pv) => videoMap.get(pv.videoId))
        .filter((v): v is LibraryVideoRecord => Boolean(v));
    }
    const rules = parseSmartPlaylistRules(pl.rulesJson);
    if (!rules) return [];
    return evaluateSmartPlaylist(videos, playbackHistory, rules);
  };

  const selectedPlaylist = playlists.find((p) => p.id === selectedId) || null;
  const selectedVideos = useMemo(
    () => (selectedPlaylist ? resolvePlaylistVideos(selectedPlaylist) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedPlaylist, playlistVideos, videos, playbackHistory]
  );

  const handleCreateManual = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newManualName.trim()) return;
    const created = await onCreatePlaylist({
      name: newManualName.trim(),
      description: 'Custom manual playlist',
      playlistType: 'manual',
      rulesJson: null
    });
    setNewManualName('');
    setShowNewManualInput(false);
    setSelectedId(created.id);
  };

  const handleSaveSmart = async (payload: {
    id?: string;
    name: string;
    description: string;
    rules: SmartPlaylistRules;
  }) => {
    if (payload.id) {
      await onUpdatePlaylist(payload.id, {
        name: payload.name,
        description: payload.description,
        rulesJson: JSON.stringify(payload.rules)
      });
    } else {
      const created = await onCreatePlaylist({
        name: payload.name,
        description: payload.description,
        playlistType: 'smart-custom',
        rulesJson: JSON.stringify(payload.rules)
      });
      setSelectedId(created.id);
    }
  };

  const handleDropReorder = async (targetVideoId: string) => {
    if (!selectedPlaylist || selectedPlaylist.playlistType !== 'manual' || !dragVideoId || dragVideoId === targetVideoId) {
      setDragVideoId(null);
      return;
    }
    const ids = selectedVideos.map((v) => v.id);
    const fromIdx = ids.indexOf(dragVideoId);
    const toIdx = ids.indexOf(targetVideoId);
    if (fromIdx === -1 || toIdx === -1) {
      setDragVideoId(null);
      return;
    }
    const next = [...ids];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    setDragVideoId(null);
    await onReorderPlaylist(selectedPlaylist.id, next);
  };

  const availableToAdd = useMemo(() => {
    if (!selectedPlaylist || selectedPlaylist.playlistType !== 'manual') return [];
    const inList = new Set(selectedVideos.map((v) => v.id));
    return videos.filter((v) => !inList.has(v.id));
  }, [selectedPlaylist, selectedVideos, videos]);

  const renderPlaylistCard = (pl: LibraryPlaylistRecord) => {
    const items = resolvePlaylistVideos(pl);
    const isSmart = pl.playlistType !== 'manual';
    return (
      <div
        key={pl.id}
        role="button"
        tabIndex={0}
        onClick={() => setSelectedId(pl.id)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setSelectedId(pl.id);
          }
        }}
        className="group p-4 rounded-xl bg-[#101114] hover:bg-[#181a20] border border-white/5 hover:border-cyan-500/40 transition-all cursor-pointer flex flex-col justify-between gap-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                isSmart
                  ? 'bg-cyan-500/15 text-cyan-400 border border-cyan-500/20'
                  : 'bg-blue-500/15 text-blue-400 border border-blue-500/20'
              }`}
            >
              {isSmart ? <Sparkles className="w-4 h-4" /> : <ListVideo className="w-4 h-4" />}
            </div>
            <div className="min-w-0">
              <h4 className="text-sm font-semibold text-white truncate group-hover:text-cyan-300 transition-colors">
                {pl.name}
              </h4>
              {pl.description && (
                <p className="text-[11px] text-gray-400 truncate">{pl.description}</p>
              )}
            </div>
          </div>
          <span className="font-mono-time text-xs font-bold text-cyan-300 bg-black/50 px-2 py-0.5 rounded-md border border-white/5 shrink-0">
            {items.length}
          </span>
        </div>

        <div className="flex items-center justify-between pt-2 border-t border-white/5 text-[11px] text-gray-500">
          <span>
            {pl.playlistType === 'smart-builtin'
              ? 'Built-in Smart'
              : pl.playlistType === 'smart-custom'
                ? 'Custom Smart'
                : 'Manual'}
          </span>
          {items.length > 0 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onPlayQueue(items, false);
              }}
              className="inline-flex items-center gap-1 text-cyan-400 hover:text-cyan-300 font-semibold"
            >
              <Play className="w-3 h-3 fill-cyan-400" />
              Play All
            </button>
          )}
        </div>
      </div>
    );
  };

  // DETAIL VIEW FOR SELECTED PLAYLIST
  if (selectedPlaylist) {
    const isManual = selectedPlaylist.playlistType === 'manual';
    const isCustomSmart = selectedPlaylist.playlistType === 'smart-custom';

    return (
      <div className="p-4 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <button
              type="button"
              onClick={() => setSelectedId(null)}
              className="inline-flex items-center gap-1.5 text-xs text-gray-400 hover:text-cyan-300 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>All Playlists</span>
            </button>
            {renamingId === selectedPlaylist.id ? (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (renameText.trim()) {
                    await onUpdatePlaylist(selectedPlaylist.id, { name: renameText.trim() });
                  }
                  setRenamingId(null);
                }}
                className="flex items-center gap-2"
              >
                <input
                  type="text"
                  autoFocus
                  value={renameText}
                  onChange={(e) => setRenameText(e.target.value)}
                  className="bg-black/60 border border-cyan-500/50 rounded-lg px-3 py-1.5 text-lg font-bold text-white focus:outline-none"
                />
                <button
                  type="submit"
                  className="px-3 py-1.5 rounded-lg bg-cyan-500 text-black text-xs font-bold"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => setRenamingId(null)}
                  className="px-2 py-1.5 rounded-lg bg-white/10 text-gray-300 text-xs"
                >
                  Cancel
                </button>
              </form>
            ) : (
              <h2 className="text-2xl font-bold text-white tracking-tight flex items-center gap-2.5">
                <span>{selectedPlaylist.name}</span>
                <span className="text-xs font-mono-time font-semibold text-gray-400">
                  ({selectedVideos.length})
                </span>
              </h2>
            )}
            {selectedPlaylist.description && (
              <p className="text-xs text-gray-400">{selectedPlaylist.description}</p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {selectedVideos.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => onPlayQueue(selectedVideos, false)}
                  className="px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-black text-xs font-bold flex items-center gap-1.5 transition-colors"
                >
                  <Play className="w-3.5 h-3.5 fill-black" />
                  Play All
                </button>
                <button
                  type="button"
                  onClick={() => onPlayQueue(selectedVideos, true)}
                  className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors"
                >
                  <Shuffle className="w-3.5 h-3.5 text-cyan-400" />
                  Shuffle
                </button>
              </>
            )}

            {isManual && (
              <button
                type="button"
                onClick={() => {
                  setRenamingId(selectedPlaylist.id);
                  setRenameText(selectedPlaylist.name);
                }}
                className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-gray-300 text-xs font-semibold flex items-center gap-1.5"
              >
                <Pencil className="w-3.5 h-3.5" />
                Rename
              </button>
            )}

            {isCustomSmart && (
              <button
                type="button"
                onClick={() => {
                  setEditingSmart(selectedPlaylist);
                  setBuilderOpen(true);
                }}
                className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-cyan-300 text-xs font-semibold flex items-center gap-1.5"
              >
                <Pencil className="w-3.5 h-3.5" />
                Edit Rules
              </button>
            )}

            {(isManual || isCustomSmart) && (
              <button
                type="button"
                onClick={async () => {
                  await onDeletePlaylist(selectedPlaylist.id);
                  setSelectedId(null);
                }}
                className="px-3 py-2 rounded-xl bg-red-500/10 hover:bg-red-500/20 text-red-400 text-xs font-semibold flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete
              </button>
            )}
          </div>
        </div>

        {/* Manual playlist add video bar */}
        {isManual && availableToAdd.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 p-3 rounded-xl bg-[#101114] border border-white/5">
            <select
              aria-label="Select video to add to playlist"
              value={addVideoId}
              onChange={(e) => setAddVideoId(e.target.value)}
              className="flex-1 min-w-[180px] bg-black/60 border border-white/10 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
            >
              <option value="">Choose a video to add...</option>
              {availableToAdd.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.title}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!addVideoId}
              onClick={async () => {
                if (!addVideoId) return;
                await onAddToPlaylist(selectedPlaylist.id, [addVideoId]);
                setAddVideoId('');
              }}
              className="px-3.5 py-2 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/30 text-cyan-300 text-xs font-semibold disabled:opacity-40 flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Video
            </button>
          </div>
        )}

        {/* Playlist videos */}
        {selectedVideos.length === 0 ? (
          <div className="p-10 rounded-2xl bg-[#101114] border border-white/5 text-center space-y-2">
            <ListVideo className="w-8 h-8 text-gray-600 mx-auto" />
            <p className="text-sm font-semibold text-gray-300">No videos match this playlist yet</p>
            <p className="text-xs text-gray-500">
              {isManual
                ? 'Use the selector above or right-click any video card to add items.'
                : 'Smart playlists update automatically as you watch, favorite, or import videos.'}
            </p>
          </div>
        ) : isManual ? (
          <div className="space-y-2">
            <p className="text-[11px] text-gray-500">Drag rows to reorder playback sequence.</p>
            {selectedVideos.map((video) => (
              <div
                key={video.id}
                draggable
                onDragStart={() => setDragVideoId(video.id)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => handleDropReorder(video.id)}
                className={`flex items-center gap-2 rounded-xl transition-opacity ${
                  dragVideoId === video.id ? 'opacity-50' : 'opacity-100'
                }`}
              >
                <span className="cursor-grab active:cursor-grabbing p-1.5 text-gray-600 hover:text-gray-300">
                  <GripVertical className="w-4 h-4" />
                </span>
                <div className="flex-1 min-w-0">
                  <VideoCard
                    video={video}
                    history={historyMap.get(video.id)}
                    viewMode="list"
                    artworkPreference={settings.defaultArtworkPreference}
                    onPlay={(v) => onPlayQueue(selectedVideos, false, v)}
                    onToggleFavorite={onToggleFavorite}
                    onOpenContextMenu={onOpenContextMenu}
                    onOpenMore={onOpenMore}
                  />
                </div>
                <button
                  type="button"
                  aria-label={`Remove ${video.title} from playlist`}
                  onClick={() => onRemoveFromPlaylist(selectedPlaylist.id, video.id)}
                  className="p-2 rounded-lg text-gray-500 hover:text-red-400 hover:bg-red-500/10 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {selectedVideos.map((video) => (
              <VideoCard
                key={video.id}
                video={video}
                history={historyMap.get(video.id)}
                viewMode="grid"
                aspectRatio={settings.posterAspectRatio}
                artworkPreference={settings.defaultArtworkPreference}
                onPlay={(v) => onPlayQueue(selectedVideos, false, v)}
                onToggleFavorite={onToggleFavorite}
                onOpenContextMenu={onOpenContextMenu}
                onOpenMore={onOpenMore}
              />
            ))}
          </div>
        )}

        <SmartPlaylistBuilderModal
          isOpen={builderOpen}
          editingPlaylist={editingSmart}
          videos={videos}
          playbackHistory={playbackHistory}
          onClose={() => {
            setBuilderOpen(false);
            setEditingSmart(null);
          }}
          onSave={handleSaveSmart}
        />
      </div>
    );
  }

  // OVERVIEW OF ALL PLAYLISTS
  return (
    <div className="p-4 sm:p-6 space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-white tracking-tight">Playlists</h2>
          <p className="text-xs text-gray-400 mt-0.5">
            Dynamic smart collections and custom manual queues
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowNewManualInput((s) => !s)}
            className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            New Playlist
          </button>
          <button
            type="button"
            onClick={() => {
              setEditingSmart(null);
              setBuilderOpen(true);
            }}
            className="px-3.5 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-black text-xs font-bold flex items-center gap-1.5 transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5" />
            New Smart Playlist
          </button>
        </div>
      </div>

      {showNewManualInput && (
        <form
          onSubmit={handleCreateManual}
          className="flex flex-wrap items-center gap-2 p-3 rounded-xl bg-[#101114] border border-cyan-500/30"
        >
          <input
            type="text"
            autoFocus
            value={newManualName}
            onChange={(e) => setNewManualName(e.target.value)}
            placeholder="Manual playlist name..."
            className="flex-1 min-w-[200px] bg-black/60 border border-white/10 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
          />
          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-black text-xs font-bold"
          >
            Create
          </button>
          <button
            type="button"
            onClick={() => setShowNewManualInput(false)}
            className="px-3 py-2 rounded-lg bg-white/10 text-gray-300 text-xs"
          >
            Cancel
          </button>
        </form>
      )}

      {/* Manual Playlists */}
      <section className="space-y-3">
        <h3 className="text-xs font-bold uppercase tracking-wider text-gray-400">
          Your Playlists ({manuals.length})
        </h3>
        {manuals.length === 0 ? (
          <div className="p-6 rounded-xl bg-[#101114] border border-white/5 text-xs text-gray-400">
            No manual playlists yet. Click <span className="text-white font-semibold">New Playlist</span> to curate your own queue.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
            {manuals.map(renderPlaylistCard)}
          </div>
        )}
      </section>

      {/* Custom Smart Playlists */}
      {customs.length > 0 && (
        <section className="space-y-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-cyan-400/80">
            Custom Smart Playlists ({customs.length})
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
            {customs.map(renderPlaylistCard)}
          </div>
        </section>
      )}

      {/* 11 Built-in Smart Playlists */}
      <section className="space-y-3">
        <h3 className="text-xs font-bold uppercase tracking-wider text-gray-400">
          Built-in Smart Playlists ({builtIns.length})
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
          {builtIns.map(renderPlaylistCard)}
        </div>
      </section>

      <SmartPlaylistBuilderModal
        isOpen={builderOpen}
        editingPlaylist={editingSmart}
        videos={videos}
        playbackHistory={playbackHistory}
        onClose={() => {
          setBuilderOpen(false);
          setEditingSmart(null);
        }}
        onSave={handleSaveSmart}
      />
    </div>
  );
};
