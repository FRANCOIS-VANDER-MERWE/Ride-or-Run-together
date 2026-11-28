/**
 * The dedicated Apple Music API (api.music.apple.com). This is the ONLY
 * Apple catalog source in the app: no iTunes Search API anywhere.
 *
 * Catalog search needs the MusicKit developer token (the same one used
 * for MusicKit JS on web). Tracks come back as real catalog resources,
 * so the IDs handed to MusicKit for queueing are the catalog's own
 * playParams IDs, and previews come from the resource's previews array.
 */
import { Platform } from 'react-native';

import type { CanonicalTrack } from './types';
import { ProviderError } from './types';

const API_BASE = 'https://api.music.apple.com/v1';
export const DEFAULT_STOREFRONT = 'us';

export function getAppleDeveloperToken(): string {
  // Web keeps the origin-claimed token: MusicKit JS needs it to queue and
  // play, and the browser sends a matching Origin header with every
  // request. Native fetch sends no Origin header, so a token carrying an
  // origin claim 401s on mobile even though it works on web (verified
  // Nov 27, 2026: curl without Origin -> 401, with Origin -> 200).
  // Native therefore uses a second token minted without --origin when
  // one is configured, and falls back to the shared token otherwise.
  if (Platform.OS !== 'web') {
    const native = (
      process.env.EXPO_PUBLIC_APPLE_MUSICKIT_DEVELOPER_TOKEN_NATIVE ?? ''
    ).trim();
    if (native) return native;
  }
  return (
    process.env.EXPO_PUBLIC_APPLE_MUSICKIT_DEVELOPER_TOKEN ?? ''
  ).trim();
}

interface AppleArtwork {
  url?: string;
}

interface AppleSongAttributes {
  name?: string;
  artistName?: string;
  albumName?: string;
  artwork?: AppleArtwork;
  durationInMillis?: number;
  isrc?: string;
  contentRating?: string;
  url?: string;
  previews?: { url?: string }[];
  playParams?: { id?: string; kind?: string };
}

interface AppleSongResource {
  id: string;
  attributes?: AppleSongAttributes;
}

function songToTrack(song: AppleSongResource): CanonicalTrack | null {
  const a = song.attributes;
  if (!a?.name) return null;
  const catalogId = a.playParams?.id ?? song.id;
  return {
    isrc: a.isrc ?? '',
    title: a.name,
    artist: a.artistName ?? '',
    album: a.albumName,
    artworkUrl: a.artwork?.url
      ?.replace('{w}', '600')
      .replace('{h}', '600'),
    durationMs: a.durationInMillis ?? 0,
    bpm: null,
    explicit: a.contentRating === 'explicit',
    previewUrl: a.previews?.[0]?.url ?? null,
    appleMusicUrl: a.url,
    providerIds: { apple: catalogId },
  };
}

async function appleFetch(path: string): Promise<unknown> {
  const token = getAppleDeveloperToken();
  if (!token) {
    throw new ProviderError(
      'not_configured',
      'Apple Music needs the MusicKit developer token. Set EXPO_PUBLIC_APPLE_MUSICKIT_DEVELOPER_TOKEN in .env (mint one with: npm run mint:apple-token) and restart Metro.'
    );
  }
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw new ProviderError(
      'network',
      `Apple Music API returned ${res.status} for ${path.split('?')[0]}.`
    );
  }
  return res.json();
}

/** Search the Apple Music catalog (dedicated API, not iTunes). */
export async function searchAppleCatalog(
  term: string,
  limit = 15,
  storefront: string = DEFAULT_STOREFRONT
): Promise<CanonicalTrack[]> {
  const data = (await appleFetch(
    `/catalog/${storefront}/search?term=${encodeURIComponent(term)}&types=songs&limit=${limit}`
  )) as { results?: { songs?: { data?: AppleSongResource[] } } };
  const songs = data?.results?.songs?.data ?? [];
  return songs
    .map(songToTrack)
    .filter((t): t is CanonicalTrack => t !== null);
}

/** Exact catalog lookup by ISRC, through the dedicated API filter. */
export async function lookupAppleSongByIsrc(
  isrc: string,
  storefront: string = DEFAULT_STOREFRONT
): Promise<CanonicalTrack | null> {
  const data = (await appleFetch(
    `/catalog/${storefront}/songs?filter%5Bisrc%5D=${encodeURIComponent(isrc)}`
  )) as { data?: AppleSongResource[] };
  const song = data?.data?.[0];
  return song ? songToTrack(song) : null;
}

/**
 * Best preview URL for a track, from the Apple Music catalog only:
 * the track's own preview, then an ISRC match, then a title/artist
 * search. Returns null (never throws) when nothing is available, so
 * callers decide what the absence means.
 */
export async function findApplePreviewUrl(
  track: CanonicalTrack
): Promise<string | null> {
  if (track.previewUrl) return track.previewUrl;
  // Each strategy gets its own try: a rejected ISRC lookup (or any other
  // single failure) must not take the title search down with it.
  if (track.isrc) {
    try {
      const byIsrc = await lookupAppleSongByIsrc(track.isrc);
      if (byIsrc?.previewUrl) return byIsrc.previewUrl;
    } catch {
      // Fall through to search.
    }
  }
  try {
    const results = await searchAppleCatalog(
      `${track.title} ${track.artist}`,
      5
    );
    const title = track.title.toLowerCase();
    const match =
      results.find((r) => r.title.toLowerCase() === title && r.previewUrl) ??
      results.find((r) => r.previewUrl);
    return match?.previewUrl ?? null;
  } catch {
    return null;
  }
}
