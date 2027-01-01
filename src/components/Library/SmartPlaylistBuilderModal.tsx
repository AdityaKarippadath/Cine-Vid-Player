import React, { useState, useEffect, useMemo } from 'react';
import { Sparkles, Plus, Trash2, Check } from 'lucide-react';
import { Modal } from '../Common/Modal';
import {
  LibraryPlaylistRecord,
  LibrarySortField,
  LibraryVideoRecord,
  PlaybackHistoryRecord,
  SmartPlaylistCondition,
  SmartPlaylistRules,
  SmartRuleField,
  SmartRuleOperator,
  SortDirection
} from '../../shared/types';
import { evaluateSmartPlaylist, parseSmartPlaylistRules } from '../../utils/smartPlaylists';

interface SmartPlaylistBuilderModalProps {
  isOpen: boolean;
  editingPlaylist?: LibraryPlaylistRecord | null;
  videos: LibraryVideoRecord[];
  playbackHistory: PlaybackHistoryRecord[];
  onClose: () => void;
  onSave: (payload: {
    id?: string;
    name: string;
    description: string;
    rules: SmartPlaylistRules;
  }) => Promise<unknown>;
}

const FIELD_OPTIONS: Array<{ value: SmartRuleField; label: string }> = [
  { value: 'resolution', label: 'Resolution' },
  { value: 'duration', label: 'Duration (seconds)' },
  { value: 'format', label: 'Format' },
  { value: 'watched', label: 'Watched Status' },
  { value: 'favorite', label: 'Favorite' },
  { value: 'title', label: 'Title' },
  { value: 'fileSize', label: 'File Size (MB)' },
  { value: 'dateAdded', label: 'Date Added (days)' },
  { value: 'lastPlayed', label: 'Last Played (days)' },
  { value: 'folder', label: 'Folder' }
];

function getOperatorsForField(field: SmartRuleField): Array<{ value: SmartRuleOperator; label: string }> {
  switch (field) {
    case 'duration':
    case 'fileSize':
      return [
        { value: 'gt', label: 'Greater than' },
        { value: 'gte', label: 'At least' },
        { value: 'lt', label: 'Less than' },
        { value: 'lte', label: 'At most' },
        { value: 'equals', label: 'Equals' }
      ];
    case 'watched':
    case 'favorite':
      return [{ value: 'equals', label: 'Is' }];
    case 'dateAdded':
      return [{ value: 'withinDays', label: 'Within last (days)' }];
    case 'lastPlayed':
      return [
        { value: 'withinDays', label: 'Within last (days)' },
        { value: 'isEmpty', label: 'Never played' }
      ];
    case 'resolution':
    case 'format':
      return [
        { value: 'equals', label: 'Equals' },
        { value: 'notEquals', label: 'Not equals' }
      ];
    case 'folder':
    case 'title':
    default:
      return [
        { value: 'contains', label: 'Contains' },
        { value: 'equals', label: 'Equals' },
        { value: 'notEquals', label: 'Not equals' }
      ];
  }
}

function defaultCondition(field: SmartRuleField = 'resolution'): SmartPlaylistCondition {
  const id = `cond_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  switch (field) {
    case 'resolution':
      return { id, field, operator: 'equals', value: '1080p' };
    case 'format':
      return { id, field, operator: 'equals', value: 'MP4' };
    case 'duration':
      return { id, field, operator: 'gte', value: 60 };
    case 'fileSize':
      return { id, field, operator: 'gte', value: 100 };
    case 'watched':
    case 'favorite':
      return { id, field, operator: 'equals', value: true };
    case 'dateAdded':
    case 'lastPlayed':
      return { id, field, operator: 'withinDays', value: 30 };
    case 'folder':
    case 'title':
    default:
      return { id, field, operator: 'contains', value: '' };
  }
}

// Convert MB in the UI to bytes in rules for fileSize evaluation
function toEvalRules(
  matchMode: 'all' | 'any',
  conditions: SmartPlaylistCondition[],
  sortBy: LibrarySortField,
  sortDirection: SortDirection
): SmartPlaylistRules {
  return {
    matchMode,
    sortBy,
    sortDirection,
    conditions: conditions.map((c) =>
      c.field === 'fileSize' ? { ...c, value: Number(c.value) * 1024 * 1024 } : c
    )
  };
}

export const SmartPlaylistBuilderModal: React.FC<SmartPlaylistBuilderModalProps> = ({
  isOpen,
  editingPlaylist,
  videos,
  playbackHistory,
  onClose,
  onSave
}) => {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [matchMode, setMatchMode] = useState<'all' | 'any'>('all');
  const [conditions, setConditions] = useState<SmartPlaylistCondition[]>([defaultCondition('resolution')]);
  const [sortBy, setSortBy] = useState<LibrarySortField>('dateAdded');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    if (editingPlaylist) {
      setName(editingPlaylist.name);
      setDescription(editingPlaylist.description || '');
      const parsed = parseSmartPlaylistRules(editingPlaylist.rulesJson);
      if (parsed) {
        setMatchMode(parsed.matchMode);
        setSortBy(parsed.sortBy);
        setSortDirection(parsed.sortDirection);
        setConditions(
          parsed.conditions.map((c) =>
            c.field === 'fileSize'
              ? { ...c, value: Math.round(Number(c.value) / (1024 * 1024)) }
              : c
          )
        );
      }
    } else {
      setName('');
      setDescription('');
      setMatchMode('all');
      setSortBy('dateAdded');
      setSortDirection('desc');
      setConditions([defaultCondition('resolution')]);
    }
  }, [isOpen, editingPlaylist]);

  const evalRules = useMemo(
    () => toEvalRules(matchMode, conditions, sortBy, sortDirection),
    [matchMode, conditions, sortBy, sortDirection]
  );

  const previewMatches = useMemo(
    () => evaluateSmartPlaylist(videos, playbackHistory, evalRules),
    [videos, playbackHistory, evalRules]
  );

  const updateCondition = (id: string, patch: Partial<SmartPlaylistCondition>) => {
    setConditions((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  };

  const changeField = (id: string, nextField: SmartRuleField) => {
    const fresh = defaultCondition(nextField);
    setConditions((prev) => prev.map((c) => (c.id === id ? { ...fresh, id } : c)));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Please enter a name for your smart playlist.');
      return;
    }
    await onSave({
      id: editingPlaylist?.id,
      name: name.trim(),
      description: description.trim(),
      rules: evalRules
    });
    onClose();
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={editingPlaylist ? 'Edit Smart Playlist' : 'Create Smart Playlist'}
      subtitle="Automatically groups matching videos without duplicating files"
      icon={<Sparkles className="w-5 h-5 text-cyan-400" />}
      maxWidth="max-w-2xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4 text-xs">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label htmlFor="sp-name" className="text-[11px] font-semibold text-gray-300">
              Playlist Name
            </label>
            <input
              id="sp-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Unwatched 4K Movies"
              className="w-full bg-black/60 border border-white/10 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-cyan-500"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="sp-desc" className="text-[11px] font-semibold text-gray-300">
              Description (optional)
            </label>
            <input
              id="sp-desc"
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Weekend movie queue"
              className="w-full bg-black/60 border border-white/10 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-cyan-500"
            />
          </div>
        </div>

        {/* Match mode header */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/5">
          <div className="flex items-center gap-2">
            <span className="text-gray-300">Match</span>
            <select
              value={matchMode}
              onChange={(e) => setMatchMode(e.target.value as 'all' | 'any')}
              className="bg-black/60 border border-white/10 rounded-lg px-2.5 py-1.5 text-cyan-300 font-semibold focus:outline-none focus:border-cyan-500"
            >
              <option value="all">ALL conditions (AND)</option>
              <option value="any">ANY condition (OR)</option>
            </select>
          </div>
          <span className="font-mono-time text-cyan-300 text-[11px]">
            {previewMatches.length} matching video{previewMatches.length === 1 ? '' : 's'}
          </span>
        </div>

        {/* Condition rows */}
        <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
          {conditions.map((cond) => {
            const ops = getOperatorsForField(cond.field);
            return (
              <div
                key={cond.id}
                className="flex flex-wrap sm:flex-nowrap items-center gap-2 p-2.5 rounded-xl bg-white/[0.04] border border-white/5"
              >
                <select
                  aria-label="Condition field"
                  value={cond.field}
                  onChange={(e) => changeField(cond.id, e.target.value as SmartRuleField)}
                  className="bg-black/60 border border-white/10 rounded-lg px-2 py-1.5 text-white focus:outline-none focus:border-cyan-500"
                >
                  {FIELD_OPTIONS.map((f) => (
                    <option key={f.value} value={f.value}>
                      {f.label}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Condition operator"
                  value={cond.operator}
                  onChange={(e) =>
                    updateCondition(cond.id, { operator: e.target.value as SmartRuleOperator })
                  }
                  className="bg-black/60 border border-white/10 rounded-lg px-2 py-1.5 text-gray-200 focus:outline-none focus:border-cyan-500"
                >
                  {ops.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>

                {/* Dynamic Value Control */}
                {cond.operator === 'isEmpty' ? (
                  <span className="flex-1 text-gray-500 text-[11px] px-2">No value needed</span>
                ) : cond.field === 'watched' || cond.field === 'favorite' ? (
                  <select
                    aria-label="Condition value"
                    value={String(cond.value)}
                    onChange={(e) =>
                      updateCondition(cond.id, { value: e.target.value === 'true' })
                    }
                    className="flex-1 bg-black/60 border border-white/10 rounded-lg px-2 py-1.5 text-cyan-300 focus:outline-none focus:border-cyan-500"
                  >
                    <option value="true">True (Yes)</option>
                    <option value="false">False (No)</option>
                  </select>
                ) : cond.field === 'resolution' ? (
                  <select
                    aria-label="Resolution value"
                    value={String(cond.value)}
                    onChange={(e) => updateCondition(cond.id, { value: e.target.value })}
                    className="flex-1 bg-black/60 border border-white/10 rounded-lg px-2 py-1.5 text-cyan-300 focus:outline-none focus:border-cyan-500"
                  >
                    <option value="4K">4K</option>
                    <option value="1440p">1440p</option>
                    <option value="1080p">1080p</option>
                    <option value="720p">720p</option>
                    <option value="SD">SD</option>
                  </select>
                ) : cond.field === 'format' ? (
                  <select
                    aria-label="Format value"
                    value={String(cond.value)}
                    onChange={(e) => updateCondition(cond.id, { value: e.target.value })}
                    className="flex-1 bg-black/60 border border-white/10 rounded-lg px-2 py-1.5 text-cyan-300 focus:outline-none focus:border-cyan-500"
                  >
                    {['MP4', 'MKV', 'WEBM', 'MOV', 'AVI', 'TS'].map((fmt) => (
                      <option key={fmt} value={fmt}>
                        {fmt}
                      </option>
                    ))}
                  </select>
                ) : cond.field === 'duration' ||
                  cond.field === 'fileSize' ||
                  cond.field === 'dateAdded' ||
                  cond.field === 'lastPlayed' ? (
                  <input
                    aria-label="Numeric condition value"
                    type="number"
                    min={0}
                    value={String(cond.value)}
                    onChange={(e) =>
                      updateCondition(cond.id, { value: Number(e.target.value) || 0 })
                    }
                    className="flex-1 min-w-[70px] bg-black/60 border border-white/10 rounded-lg px-2.5 py-1.5 text-white font-mono-time focus:outline-none focus:border-cyan-500"
                  />
                ) : (
                  <input
                    aria-label="Text condition value"
                    type="text"
                    value={String(cond.value)}
                    onChange={(e) => updateCondition(cond.id, { value: e.target.value })}
                    placeholder="Enter text..."
                    className="flex-1 min-w-[90px] bg-black/60 border border-white/10 rounded-lg px-2.5 py-1.5 text-white focus:outline-none focus:border-cyan-500"
                  />
                )}

                <button
                  type="button"
                  aria-label="Remove condition"
                  onClick={() => setConditions((prev) => prev.filter((c) => c.id !== cond.id))}
                  disabled={conditions.length <= 1}
                  className="p-1.5 rounded-lg text-gray-500 hover:text-red-400 hover:bg-red-500/10 disabled:opacity-30 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => setConditions((prev) => [...prev, defaultCondition('format')])}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-gray-200 font-semibold transition-colors"
        >
          <Plus className="w-3.5 h-3.5 text-cyan-400" />
          <span>Add Condition</span>
        </button>

        {/* Sorting */}
        <div className="grid grid-cols-2 gap-3 pt-2 border-t border-white/5">
          <div className="space-y-1">
            <label htmlFor="sp-sort" className="text-[11px] font-semibold text-gray-300">
              Sort By
            </label>
            <select
              id="sp-sort"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as LibrarySortField)}
              className="w-full bg-black/60 border border-white/10 rounded-lg px-2.5 py-1.5 text-white focus:outline-none focus:border-cyan-500"
            >
              <option value="dateAdded">Date Added</option>
              <option value="lastPlayed">Last Played</option>
              <option value="title">Title</option>
              <option value="duration">Duration</option>
              <option value="fileSize">File Size</option>
              <option value="resolution">Resolution</option>
              <option value="year">Release Year</option>
              <option value="rating">Rating</option>
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor="sp-dir" className="text-[11px] font-semibold text-gray-300">
              Direction
            </label>
            <select
              id="sp-dir"
              value={sortDirection}
              onChange={(e) => setSortDirection(e.target.value as SortDirection)}
              className="w-full bg-black/60 border border-white/10 rounded-lg px-2.5 py-1.5 text-white focus:outline-none focus:border-cyan-500"
            >
              <option value="desc">Descending</option>
              <option value="asc">Ascending</option>
            </select>
          </div>
        </div>

        {error && <p className="text-red-400 text-[11px]">{error}</p>}

        <div className="pt-3 border-t border-white/10 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-gray-300 font-semibold transition-colors"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-black font-bold flex items-center gap-1.5 transition-colors"
          >
            <Check className="w-4 h-4" />
            <span>{editingPlaylist ? 'Update Smart Playlist' : 'Create Smart Playlist'}</span>
          </button>
        </div>
      </form>
    </Modal>
  );
};
