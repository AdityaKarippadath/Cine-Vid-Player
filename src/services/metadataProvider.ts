import { TmdbSearchResult } from '../shared/types';

const TMDB_API_BASE = 'https://api.themoviedb.org/3';
const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p';

const TMDB_GENRES: Record<number, string> = {
  28: 'Action',
  12: 'Adventure',
  16: 'Animation',
  35: 'Comedy',
  80: 'Crime',
  99: 'Documentary',
  18: 'Drama',
  10751: 'Family',
  14: 'Fantasy',
  36: 'History',
  27: 'Horror',
  10402: 'Music',
  9648: 'Mystery',
  10749: 'Romance',
  878: 'Sci-Fi',
  53: 'Thriller',
  10752: 'War',
  37: 'Western'
};

interface RawTmdbResult {
  id: number;
  media_type?: 'movie' | 'tv' | 'person';
  title?: string;
  name?: string;
  release_date?: string;
  first_air_date?: string;
  overview?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  genre_ids?: number[];
  vote_average?: number;
}

function buildSafeTmdbImageUrl(path: string | null | undefined, size: 'w500' | 'w1280'): string | undefined {
  if (!path || !/^\/[a-zA-Z0-9._-]+\.(jpg|jpeg|png|webp)$/i.test(path)) {
    return undefined;
  }
  return `${TMDB_IMAGE_BASE}/${size}${path}`;
}

/**
 * Optional TMDB metadata lookup using the user's own API key.
 * Never uploads local video files — only queries title and optional release year.
 */
export async function searchTmdbMetadata(
  query: string,
  apiKey: string,
  year?: number | null
): Promise<TmdbSearchResult[]> {
  const cleanKey = apiKey.trim();
  const cleanQuery = query.trim();
  if (!cleanKey) {
    throw new Error('Configure your TMDB API key in Settings → Metadata to fetch artwork.');
  }
  if (!cleanQuery) {
    return [];
  }

  const params = new URLSearchParams({
    api_key: cleanKey,
    query: cleanQuery,
    include_adult: 'false',
    language: 'en-US'
  });
  if (year && year >= 1900 && year <= 2035) {
    params.set('year', String(year));
  }

  const url = `${TMDB_API_BASE}/search/multi?${params.toString()}`;
  const response = await fetch(url, {
    method: 'GET',
    headers: { Accept: 'application/json' }
  });

  if (response.status === 401) {
    throw new Error('Invalid TMDB API key. Please check Settings → Metadata.');
  }
  if (!response.ok) {
    throw new Error(`Metadata lookup failed (${response.status}).`);
  }

  const json = (await response.json()) as { results?: RawTmdbResult[] };
  const items = (json.results || []).filter(
    (r) => r.media_type === 'movie' || r.media_type === 'tv' || r.title || r.name
  );

  return items.slice(0, 8).map((item) => {
    const dateStr = item.release_date || item.first_air_date || '';
    const parsedYear = dateStr.length >= 4 ? Number.parseInt(dateStr.slice(0, 4), 10) : undefined;
    return {
      tmdbId: item.id,
      title: item.title || item.name || cleanQuery,
      year: Number.isFinite(parsedYear) ? parsedYear : undefined,
      overview: item.overview || '',
      posterUrl: buildSafeTmdbImageUrl(item.poster_path, 'w500'),
      backdropUrl: buildSafeTmdbImageUrl(item.backdrop_path, 'w1280'),
      genres: (item.genre_ids || []).map((id) => TMDB_GENRES[id]).filter(Boolean),
      rating: typeof item.vote_average === 'number' ? Number(item.vote_average.toFixed(1)) : undefined,
      cast: [],
      mediaType: item.media_type === 'tv' ? 'tv' : 'movie'
    };
  });
}

/**
 * Fetches top cast names for a selected TMDB movie or TV result.
 */
export async function fetchTmdbCast(
  tmdbId: number,
  mediaType: 'movie' | 'tv',
  apiKey: string
): Promise<string[]> {
  const cleanKey = apiKey.trim();
  if (!cleanKey || !Number.isFinite(tmdbId)) return [];
  try {
    const endpoint = mediaType === 'tv' ? 'tv' : 'movie';
    const url = `${TMDB_API_BASE}/${endpoint}/${encodeURIComponent(String(tmdbId))}/credits?api_key=${encodeURIComponent(cleanKey)}`;
    const res = await fetch(url);
    if (!res.ok) return [];
    const data = (await res.json()) as { cast?: Array<{ name?: string }> };
    return (data.cast || [])
      .map((c) => c.name || '')
      .filter(Boolean)
      .slice(0, 8);
  } catch {
    return [];
  }
}
