import React, { useState, useEffect } from 'react';
import {
  Info,
  Search,
  Loader2,
  Star,
  Film,
  Sparkles,
  Check,
  AlertCircle,
  HardDrive
} from 'lucide-react';
import { Modal } from '../Common/Modal';
import {
  ArtworkPreference,
  LibrarySettings,
  LibraryVideoRecord,
  TmdbSearchResult
} from '../../shared/types';
import { searchTmdbMetadata, fetchTmdbCast } from '../../services/metadataProvider';
import { formatFileSize, getPreferredArtwork, getResolutionBadge } from '../../utils/smartPlaylists';
import { formatTime } from '../../utils/formatTime';

interface MetadataModalProps {
  isOpen: boolean;
  video: LibraryVideoRecord | null;
  librarySettings: LibrarySettings;
  onClose: () => void;
  onSave: (videoId: string, updates: Partial<LibraryVideoRecord>) => Promise<unknown>;
  onOpenMetadataSettings?: () => void;
}

export const MetadataModal: React.FC<MetadataModalProps> = ({
  isOpen,
  video,
  librarySettings,
  onClose,
  onSave,
  onOpenMetadataSettings
}) => {
  const [title, setTitle] = useState('');
  const [year, setYear] = useState('');
  const [overview, setOverview] = useState('');
  const [genresText, setGenresText] = useState('');
  const [rating, setRating] = useState('');
  const [castText, setCastText] = useState('');
  const [artworkPreference, setArtworkPreference] = useState<ArtworkPreference>('generated');
  const [posterPath, setPosterPath] = useState<string | null>(null);
  const [backdropPath, setBackdropPath] = useState<string | null>(null);
  const [tmdbId, setTmdbId] = useState<number | null>(null);

  // TMDB search state
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchResults, setSearchResults] = useState<TmdbSearchResult[]>([]);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!video || !isOpen) return;
    setTitle(video.title || '');
    setYear(video.year ? String(video.year) : '');
    setOverview(video.overview || '');
    setGenresText((video.genres || []).join(', '));
    setRating(video.rating !== null && video.rating !== undefined ? String(video.rating) : '');
    setCastText((video.cast || []).join(', '));
    setArtworkPreference(video.artworkPreference || librarySettings.defaultArtworkPreference);
    setPosterPath(video.posterPath || null);
    setBackdropPath(video.backdropPath || null);
    setTmdbId(video.tmdbId || null);
    setSearchQuery(video.title || '');
    setSearchResults([]);
    setSearchError(null);
  }, [video, isOpen, librarySettings.defaultArtworkPreference]);

  if (!video) return null;

  const resBadge = getResolutionBadge(video.width, video.height);
  const previewUrl = getPreferredArtwork({
    ...video,
    posterPath,
    artworkPreference
  });

  const handleTmdbSearch = async () => {
    setSearchError(null);
    setSearchResults([]);
    if (!librarySettings.tmdbApiKey.trim()) {
      setSearchError('Add your optional TMDB API key in Settings → Metadata to search online artwork.');
      return;
    }
    setIsSearching(true);
    try {
      const parsedYear = year ? Number.parseInt(year, 10) : null;
      const results = await searchTmdbMetadata(searchQuery || title, librarySettings.tmdbApiKey, parsedYear);
      setSearchResults(results);
      if (results.length === 0) {
        setSearchError('No matching titles found on TMDB.');
      }
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Unable to reach TMDB metadata service.');
    } finally {
      setIsSearching(false);
    }
  };

  const handleApplyTmdb = async (item: TmdbSearchResult) => {
    setTitle(item.title);
    if (item.year) setYear(String(item.year));
    setOverview(item.overview);
    setGenresText(item.genres.join(', '));
    if (item.rating !== undefined) setRating(String(item.rating));
    if (item.posterUrl) setPosterPath(item.posterUrl);
    if (item.backdropUrl) setBackdropPath(item.backdropUrl);
    setArtworkPreference('external');
    setTmdbId(item.tmdbId);

    const cast = await fetchTmdbCast(item.tmdbId, item.mediaType, librarySettings.tmdbApiKey);
    if (cast.length > 0) {
      setCastText(cast.join(', '));
    }
    setSearchResults([]);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    try {
      const parsedYear = year.trim() ? Number.parseInt(year.trim(), 10) : null;
      const parsedRating = rating.trim() ? Number.parseFloat(rating.trim()) : null;
      await onSave(video.id, {
        title: title.trim() || video.title,
        year: parsedYear && Number.isFinite(parsedYear) ? parsedYear : null,
        overview: overview.trim() || null,
        genres: genresText
          .split(',')
          .map((g) => g.trim())
          .filter(Boolean),
        rating:
          parsedRating !== null && Number.isFinite(parsedRating)
            ? Math.max(0, Math.min(10, Number(parsedRating.toFixed(1))))
            : null,
        cast: castText
          .split(',')
          .map((c) => c.trim())
          .filter(Boolean),
        artworkPreference,
        posterPath,
        backdropPath,
        tmdbId,
        metadataSource: tmdbId ? 'tmdb' : 'manual'
      });
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Video Info & Metadata"
      subtitle={video.fileName}
      icon={<Info className="w-5 h-5 text-cyan-400" />}
      maxWidth="max-w-3xl"
    >
      <form onSubmit={handleSave} className="space-y-5 text-xs">
        {/* Top preview & technical file info */}
        <div className="flex flex-col sm:flex-row gap-4 p-4 rounded-xl bg-black/40 border border-white/5">
          <div className="w-full sm:w-44 aspect-video rounded-lg overflow-hidden bg-[#181a20] shrink-0 border border-white/10">
            {previewUrl ? (
              <img src={previewUrl} alt={title || video.title} className="w-full h-full object-cover" />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-gray-500">
                <Film className="w-8 h-8 opacity-50" />
              </div>
            )}
          </div>
          <div className="flex-1 space-y-2 min-w-0">
            <div className="grid grid-cols-2 gap-2 text-[11px] font-mono-time">
              <div className="p-2 rounded-lg bg-white/5">
                <span className="text-gray-500 block text-[10px]">Format</span>
                <span className="text-white font-semibold">{video.containerFormat}</span>
              </div>
              <div className="p-2 rounded-lg bg-white/5">
                <span className="text-gray-500 block text-[10px]">Resolution</span>
                <span className="text-cyan-300 font-semibold">
                  {video.width && video.height
                    ? `${video.width}×${video.height}${resBadge ? ` (${resBadge})` : ''}`
                    : 'Auto-detect'}
                </span>
              </div>
              <div className="p-2 rounded-lg bg-white/5">
                <span className="text-gray-500 block text-[10px]">Duration</span>
                <span className="text-white font-semibold">
                  {video.duration > 0 ? formatTime(video.duration, video.duration >= 3600) : '—'}
                </span>
              </div>
              <div className="p-2 rounded-lg bg-white/5">
                <span className="text-gray-500 block text-[10px]">File Size</span>
                <span className="text-white font-semibold flex items-center gap-1">
                  <HardDrive className="w-3 h-3 text-gray-400" />
                  {video.fileSize > 0 ? formatFileSize(video.fileSize) : 'Stream'}
                </span>
              </div>
            </div>
            <div className="text-[11px] text-gray-500 truncate" title={video.filePath}>
              Path: {video.filePath}
            </div>
          </div>
        </div>

        {/* Optional TMDB enrichment section */}
        <div className="p-4 rounded-xl bg-white/[0.03] border border-white/5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h4 className="font-semibold text-white flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
                <span>Optional Online Metadata Lookup (TMDB)</span>
              </h4>
              <p className="text-[11px] text-gray-400 mt-0.5">
                Queries title and year only — local video files are never uploaded.
              </p>
            </div>
            {!librarySettings.tmdbApiKey.trim() && onOpenMetadataSettings && (
              <button
                type="button"
                onClick={onOpenMetadataSettings}
                className="px-2.5 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-cyan-300 text-[11px] font-semibold whitespace-nowrap"
              >
                Configure Key
              </button>
            )}
          </div>

          <div className="flex gap-2">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search movie or series title..."
              className="flex-1 bg-black/60 border border-white/10 rounded-lg px-3 py-2 text-white placeholder-gray-500 focus:outline-none focus:border-cyan-500"
            />
            <button
              type="button"
              onClick={handleTmdbSearch}
              disabled={isSearching}
              className="px-3.5 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-white font-semibold flex items-center gap-1.5 disabled:opacity-50"
            >
              {isSearching ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Search className="w-3.5 h-3.5" />
              )}
              <span>Search</span>
            </button>
          </div>

          {searchError && (
            <div className="flex items-center gap-2 text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-lg px-3 py-2">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{searchError}</span>
            </div>
          )}

          {searchResults.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto pr-1">
              {searchResults.map((res) => (
                <button
                  key={`${res.mediaType}-${res.tmdbId}`}
                  type="button"
                  onClick={() => handleApplyTmdb(res)}
                  className="flex items-start gap-2.5 p-2 rounded-lg bg-black/50 hover:bg-white/10 border border-white/5 hover:border-cyan-500/40 text-left transition-colors"
                >
                  {res.posterUrl ? (
                    <img
                      src={res.posterUrl}
                      alt={res.title}
                      className="w-10 h-14 object-cover rounded shrink-0"
                    />
                  ) : (
                    <div className="w-10 h-14 rounded bg-white/5 shrink-0" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-white truncate">{res.title}</div>
                    <div className="text-[10px] text-gray-400 flex items-center gap-1.5">
                      <span>{res.year || '—'}</span>
                      <span>•</span>
                      <span className="uppercase">{res.mediaType}</span>
                      {res.rating ? (
                        <span className="text-amber-400 flex items-center gap-0.5">
                          <Star className="w-2.5 h-2.5 fill-amber-400" />
                          {res.rating}
                        </span>
                      ) : null}
                    </div>
                    <p className="text-[10px] text-gray-500 line-clamp-2 mt-0.5">{res.overview}</p>
                  </div>
                </button>
              ))}
            </div>
          )}

          <p className="text-[10px] text-gray-500">
            This product uses the TMDB API but is not endorsed or certified by TMDB.
          </p>
        </div>

        {/* Manual editable fields */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="sm:col-span-2 space-y-1">
            <label htmlFor="meta-title" className="text-[11px] font-semibold text-gray-300">
              Title
            </label>
            <input
              id="meta-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full bg-black/60 border border-white/10 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-cyan-500"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="meta-year" className="text-[11px] font-semibold text-gray-300">
              Release Year
            </label>
            <input
              id="meta-year"
              type="number"
              min={1900}
              max={2035}
              value={year}
              onChange={(e) => setYear(e.target.value)}
              placeholder="2024"
              className="w-full bg-black/60 border border-white/10 rounded-lg px-3 py-2 text-white font-mono-time focus:outline-none focus:border-cyan-500"
            />
          </div>
        </div>

        <div className="space-y-1">
          <label htmlFor="meta-overview" className="text-[11px] font-semibold text-gray-300">
            Description / Synopsis
          </label>
          <textarea
            id="meta-overview"
            rows={3}
            value={overview}
            onChange={(e) => setOverview(e.target.value)}
            placeholder="Add notes or a synopsis for this video..."
            className="w-full bg-black/60 border border-white/10 rounded-lg px-3 py-2 text-white placeholder-gray-500 focus:outline-none focus:border-cyan-500 resize-none"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="sm:col-span-2 space-y-1">
            <label htmlFor="meta-genres" className="text-[11px] font-semibold text-gray-300">
              Genres (comma separated)
            </label>
            <input
              id="meta-genres"
              type="text"
              value={genresText}
              onChange={(e) => setGenresText(e.target.value)}
              placeholder="Sci-Fi, Thriller, Drama"
              className="w-full bg-black/60 border border-white/10 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-cyan-500"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="meta-rating" className="text-[11px] font-semibold text-gray-300">
              Rating (0–10)
            </label>
            <input
              id="meta-rating"
              type="number"
              min={0}
              max={10}
              step={0.1}
              value={rating}
              onChange={(e) => setRating(e.target.value)}
              placeholder="8.5"
              className="w-full bg-black/60 border border-white/10 rounded-lg px-3 py-2 text-white font-mono-time focus:outline-none focus:border-cyan-500"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label htmlFor="meta-cast" className="text-[11px] font-semibold text-gray-300">
              Cast (comma separated)
            </label>
            <input
              id="meta-cast"
              type="text"
              value={castText}
              onChange={(e) => setCastText(e.target.value)}
              placeholder="Actor One, Actor Two"
              className="w-full bg-black/60 border border-white/10 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-cyan-500"
            />
          </div>
          <div className="space-y-1">
            <span className="text-[11px] font-semibold text-gray-300 block">Artwork Preference</span>
            <div className="grid grid-cols-2 gap-2">
              {(['generated', 'external'] as ArtworkPreference[]).map((pref) => (
                <button
                  key={pref}
                  type="button"
                  onClick={() => setArtworkPreference(pref)}
                  className={`py-2 rounded-lg font-semibold capitalize transition-colors border ${
                    artworkPreference === pref
                      ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40'
                      : 'bg-black/40 text-gray-400 border-white/10 hover:text-white'
                  }`}
                >
                  {pref === 'generated' ? 'Local Frame' : 'External Poster'}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Footer actions */}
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
            disabled={isSaving}
            className="px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-black font-bold flex items-center gap-1.5 transition-colors disabled:opacity-50"
          >
            <Check className="w-4 h-4" />
            <span>{isSaving ? 'Saving...' : 'Save Metadata'}</span>
          </button>
        </div>
      </form>
    </Modal>
  );
};
