export interface MBIDLookupResult {
  recording_mbid?: string;
  artist_mbids?: string[];
  release_mbid?: string;
  release_group_mbid?: string;
}

interface CachedMBIDResult extends MBIDLookupResult {
  cached_at: number;
  source: 'isrc' | 'text-search' | 'none';
  notFound?: boolean;
}

interface MBIDCache {
  [key: string]: CachedMBIDResult;
}

interface RecordingSearchResult {
  id: string;
  score?: number;
  title?: string;
  'artist-credit'?: Array<{ artist: { id: string; name: string } }>;
  releases?: Array<{
    id: string;
    title?: string;
    'release-group'?: { id: string };
  }>;
}

const CACHE_KEY = 'ch.lqvp.listenbrainz/mbid-cache/v2';
const CACHE_TTL = 30 * 24 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 1000;
const MIN_REQUEST_INTERVAL = 1100;

let memoryCache: MBIDCache | null = null;
let lastRequestTime = 0;

function loadCache(): MBIDCache {
  if (memoryCache) return memoryCache;
  try {
    const stored = localStorage.getItem(CACHE_KEY);
    const parsed = stored ? JSON.parse(stored) as MBIDCache : {};
    const now = Date.now();
    memoryCache = Object.fromEntries(
      Object.entries(parsed).filter(([, value]) => now - value.cached_at < CACHE_TTL),
    );
  } catch {
    memoryCache = {};
  }
  return memoryCache ?? {};
}

function saveCache(cache: MBIDCache): void {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
  } catch (error) {
    console.debug('[ListenBrainz] failed to save MBID cache', error);
  }
}

function cacheKey(artistName: string, trackName: string, albumName?: string, isrc?: string): string {
  if (isrc) {
    return [
      'isrc',
      isrc.trim().toUpperCase(),
      albumName?.trim().toLowerCase() ?? '',
    ].join('|');
  }
  return [
    'text',
    artistName.trim().toLowerCase(),
    trackName.trim().toLowerCase(),
    albumName?.trim().toLowerCase() ?? '',
  ].join('|');
}

export function getCachedMBIDs(
  artistName: string,
  trackName: string,
  albumName?: string,
  isrc?: string,
): CachedMBIDResult | null {
  const cache = loadCache();
  const key = cacheKey(artistName, trackName, albumName, isrc);
  const cached = cache[key];
  if (!cached) return null;
  if (Date.now() - cached.cached_at > CACHE_TTL) {
    delete cache[key];
    saveCache(cache);
    return null;
  }
  return cached;
}

function storeCachedMBIDs(
  artistName: string,
  trackName: string,
  result: MBIDLookupResult | null,
  source: CachedMBIDResult['source'],
  albumName?: string,
  isrc?: string,
): void {
  const cache = loadCache();
  cache[cacheKey(artistName, trackName, albumName, isrc)] = {
    ...result,
    cached_at: Date.now(),
    source,
    notFound: !result,
  };

  const entries = Object.entries(cache).sort((a, b) => a[1].cached_at - b[1].cached_at);
  while (entries.length > MAX_CACHE_ENTRIES) {
    const oldest = entries.shift();
    if (oldest) delete cache[oldest[0]];
  }
  saveCache(cache);
}

async function rateLimitedFetch(url: string): Promise<Response> {
  const now = Date.now();
  const slot = Math.max(now, lastRequestTime + MIN_REQUEST_INTERVAL);
  lastRequestTime = slot;
  const wait = slot - now;
  if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
  return fetch(url, {
    headers: {
      Accept: 'application/json',
    },
  });
}

function artistMBIDs(recording: RecordingSearchResult): string[] | undefined {
  const ids = recording['artist-credit']?.map(credit => credit.artist.id).filter(Boolean);
  return ids?.length ? ids : undefined;
}

function normalizeReleaseTitle(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function matchingRelease(recording: RecordingSearchResult, albumName?: string) {
  const releases = recording.releases ?? [];
  if (!releases.length) return undefined;
  if (!albumName) return releases.length === 1 ? releases[0] : undefined;

  const normalizedAlbum = normalizeReleaseTitle(albumName);
  const exact = releases.find(release => normalizeReleaseTitle(release.title ?? '') === normalizedAlbum);
  if (exact) return exact;

  const contained = releases.find(release => {
    const title = normalizeReleaseTitle(release.title ?? '');
    return title.length > 0 && (
      normalizedAlbum.startsWith(`${title} -`) ||
      normalizedAlbum.startsWith(`${title} (`) ||
      title.startsWith(`${normalizedAlbum} -`) ||
      title.startsWith(`${normalizedAlbum} (`)
    );
  });
  if (contained) return contained;

  return releases.length === 1 ? releases[0] : undefined;
}

function resultFromRecording(recording: RecordingSearchResult, albumName?: string): MBIDLookupResult {
  const release = matchingRelease(recording, albumName);
  return {
    recording_mbid: recording.id,
    artist_mbids: artistMBIDs(recording),
    release_mbid: release?.id,
    release_group_mbid: release?.['release-group']?.id,
  };
}

async function lookupRecordingDetails(recordingMbid: string, albumName?: string): Promise<MBIDLookupResult | null> {
  try {
    const url = `https://musicbrainz.org/ws/2/recording/${encodeURIComponent(recordingMbid)}?fmt=json&inc=artist-credits+releases+release-groups`;
    const response = await rateLimitedFetch(url);
    if (!response.ok) return null;
    const recording = await response.json() as RecordingSearchResult;
    return resultFromRecording(recording, albumName);
  } catch (error) {
    console.debug('[ListenBrainz] MusicBrainz recording details lookup failed', error);
    return null;
  }
}

async function lookupByISRC(isrc: string, albumName?: string): Promise<MBIDLookupResult | null> {
  try {
    const url = `https://musicbrainz.org/ws/2/isrc/${encodeURIComponent(isrc)}?fmt=json`;
    const response = await rateLimitedFetch(url);
    if (!response.ok) return null;
    const recordings = (await response.json()).recordings as RecordingSearchResult[] | undefined;
    const recording = recordings?.[0];
    if (!recording) return null;
    return await lookupRecordingDetails(recording.id, albumName);
  } catch (error) {
    console.debug('[ListenBrainz] MusicBrainz ISRC lookup failed', error);
    return null;
  }
}

function escapeLucene(value: string): string {
  return value.replace(/[+\-&|!(){}[\]^"~*?:\\/]/g, ' ').replace(/\s+/g, ' ').trim();
}

async function searchRecording(
  artistName: string,
  trackName: string,
  albumName?: string,
  matchAlbumName: string | undefined = albumName,
): Promise<MBIDLookupResult | null> {
  try {
    const parts = [
      `recording:"${escapeLucene(trackName)}"`,
      `artist:"${escapeLucene(artistName)}"`,
    ];
    if (albumName) parts.push(`release:"${escapeLucene(albumName)}"`);
    const query = encodeURIComponent(parts.join(' AND '));
    const url = `https://musicbrainz.org/ws/2/recording/?query=${query}&fmt=json&limit=1`;
    const response = await rateLimitedFetch(url);
    if (!response.ok) return null;
    const recordings = (await response.json()).recordings as RecordingSearchResult[] | undefined;
    const recording = recordings?.[0];
    if (!recording || (recording.score ?? 0) < 85) return null;
    return resultFromRecording(recording, matchAlbumName);
  } catch (error) {
    console.debug('[ListenBrainz] MusicBrainz recording search failed', error);
    return null;
  }
}

export async function lookupMBIDs(
  artistName: string,
  trackName: string,
  albumName?: string,
  isrc?: string,
): Promise<MBIDLookupResult | null> {
  const cached = getCachedMBIDs(artistName, trackName, albumName, isrc);
  if (cached) return cached.notFound ? null : cached;

  let result: MBIDLookupResult | null = null;
  let source: CachedMBIDResult['source'] = 'none';
  if (isrc) {
    result = await lookupByISRC(isrc, albumName);
    if (result) source = 'isrc';
  }
  if (!result) {
    result = await searchRecording(artistName, trackName, albumName);
    if (!result && albumName) {
      result = await searchRecording(artistName, trackName, undefined, albumName);
    }
    if (result) source = 'text-search';
  }

  if (result) {
    storeCachedMBIDs(artistName, trackName, result, source, albumName, isrc);
  }
  return result;
}
