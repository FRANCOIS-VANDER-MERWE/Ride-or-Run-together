/**
 * Shared music data on the backend: the track catalog, user playlists,
 * and the per-session queue plus playback state that keep every
 * rider's player in step. Tables: tracks, playlists, playlist_tracks,
 * session_queue, session_playback_state.
 *
 * Playback itself still happens on each device through the provider
 * integrations; these rows are the shared source of truth for WHAT is
 * playing. Pair reads with subscribeToTableChanges on session_queue
 * and session_playback_state for live updates.
 */
import { requireSupabase } from './supabaseClient';
import type { CanonicalTrack } from '../music/types';
import type {
  MusicProviderId,
  PlaylistRow,
  SessionPlaybackStateRow,
  SessionQueueRow,
  TrackRow,
} from './database.types';

export interface ProviderTrackInput {
  provider: MusicProviderId;
  providerTrackId: string;
  title: string;
  artist: string;
  album?: string;
  durationMs?: number;
  artworkUrl?: string;
}

/**
 * Finds or creates the catalog row for a provider track.
 *
 * Deliberately NOT a database upsert: rls_policies.sql grants tracks
 * SELECT and INSERT to authenticated users but no UPDATE, and an
 * INSERT ... ON CONFLICT DO UPDATE needs the UPDATE policy, so a
 * plain upsert fails with an RLS error for any track already in the
 * catalog (that is, any song anyone has queued before). Select
 * first, insert when missing, and re-select if a concurrent insert
 * wins the race.
 */
export async function upsertTrack(
  input: ProviderTrackInput
): Promise<TrackRow> {
  const db = requireSupabase();
  const existing = await db
    .from('tracks')
    .select('*')
    .eq('provider', input.provider)
    .eq('provider_track_id', input.providerTrackId)
    .maybeSingle();
  if (existing.error) {
    throw new Error(`[Supabase] upsertTrack lookup: ${existing.error.message}`);
  }
  if (existing.data) return existing.data;
  const { data, error } = await db
    .from('tracks')
    .insert({
      provider: input.provider,
      provider_track_id: input.providerTrackId,
      title: input.title,
      artist: input.artist,
      album: input.album ?? null,
      duration_ms: input.durationMs ?? null,
      artwork_url: input.artworkUrl ?? null,
    })
    .select('*')
    .single();
  if (!error && data) return data;
  // Lost a race with a concurrent insert of the same track: read it back.
  const retry = await db
    .from('tracks')
    .select('*')
    .eq('provider', input.provider)
    .eq('provider_track_id', input.providerTrackId)
    .maybeSingle();
  if (retry.data) return retry.data;
  throw new Error(`[Supabase] upsertTrack: ${error?.message ?? 'unknown error'}`);
}

export async function createPlaylist(
  ownerId: string,
  input: {
    name: string;
    provider?: MusicProviderId;
    providerPlaylistId?: string;
  }
): Promise<PlaylistRow> {
  const db = requireSupabase();
  const { data, error } = await db
    .from('playlists')
    .insert({
      owner_id: ownerId,
      name: input.name,
      provider: input.provider ?? null,
      provider_playlist_id: input.providerPlaylistId ?? null,
    })
    .select('*')
    .single();
  if (error) throw new Error(`[Supabase] createPlaylist: ${error.message}`);
  return data;
}

export async function fetchMyPlaylists(
  ownerId: string
): Promise<PlaylistRow[]> {
  const db = requireSupabase();
  const { data, error } = await db
    .from('playlists')
    .select('*')
    .eq('owner_id', ownerId)
    .order('created_at', { ascending: false });
  if (error) throw new Error(`[Supabase] fetchMyPlaylists: ${error.message}`);
  return data ?? [];
}

export async function fetchPlaylistTracks(
  playlistId: string
): Promise<TrackRow[]> {
  const db = requireSupabase();
  const { data, error } = await db
    .from('playlist_tracks')
    .select('position, track:tracks(*)')
    .eq('playlist_id', playlistId)
    .order('position', { ascending: true });
  if (error) {
    throw new Error(`[Supabase] fetchPlaylistTracks: ${error.message}`);
  }
  return (data ?? [])
    .map((r) => (r as { track: TrackRow | null }).track)
    .filter((t): t is TrackRow => Boolean(t));
}

export async function addTrackToPlaylist(
  playlistId: string,
  track: ProviderTrackInput
): Promise<void> {
  const db = requireSupabase();
  const trackRow = await upsertTrack(track);
  const { data: existing } = await db
    .from('playlist_tracks')
    .select('position')
    .eq('playlist_id', playlistId)
    .order('position', { ascending: false })
    .limit(1);
  const nextPosition = (existing?.[0]?.position ?? 0) + 1;
  const { error } = await db.from('playlist_tracks').insert({
    playlist_id: playlistId,
    track_id: trackRow.track_id,
    position: nextPosition,
  });
  if (error) {
    throw new Error(`[Supabase] addTrackToPlaylist: ${error.message}`);
  }
}

export async function renamePlaylist(
  playlistId: string,
  name: string
): Promise<void> {
  const db = requireSupabase();
  const { error } = await db
    .from('playlists')
    .update({ name })
    .eq('playlist_id', playlistId);
  if (error) throw new Error(`[Supabase] renamePlaylist: ${error.message}`);
}

/** The playlist's tracks go with it (playlist_tracks is ON DELETE CASCADE). */
export async function deletePlaylist(playlistId: string): Promise<void> {
  const db = requireSupabase();
  const { error } = await db
    .from('playlists')
    .delete()
    .eq('playlist_id', playlistId);
  if (error) throw new Error(`[Supabase] deletePlaylist: ${error.message}`);
}

export async function removeTrackFromPlaylist(
  playlistId: string,
  trackId: string
): Promise<void> {
  const db = requireSupabase();
  const { error } = await db
    .from('playlist_tracks')
    .delete()
    .eq('playlist_id', playlistId)
    .eq('track_id', trackId);
  if (error) {
    throw new Error(`[Supabase] removeTrackFromPlaylist: ${error.message}`);
  }
}

export async function countPlaylistTracks(playlistId: string): Promise<number> {
  const db = requireSupabase();
  const { count, error } = await db
    .from('playlist_tracks')
    .select('*', { count: 'exact', head: true })
    .eq('playlist_id', playlistId);
  if (error) {
    throw new Error(`[Supabase] countPlaylistTracks: ${error.message}`);
  }
  return count ?? 0;
}

/**
 * A catalog row becomes a playable track. The catalog has no ISRC, so
 * the provider ID carries identity (trackKey reads it first).
 */
export function trackRowToCanonical(row: TrackRow): CanonicalTrack {
  return {
    isrc: '',
    title: row.title,
    artist: row.artist,
    album: row.album ?? undefined,
    artworkUrl: row.artwork_url ?? undefined,
    durationMs: row.duration_ms ?? 0,
    bpm: null,
    providerIds:
      row.provider === 'apple_music'
        ? { apple: row.provider_track_id }
        : { spotify: row.provider_track_id },
  };
}

export async function fetchSessionQueue(
  sessionId: string
): Promise<SessionQueueRow[]> {
  const db = requireSupabase();
  const { data, error } = await db
    .from('session_queue')
    .select('*')
    .eq('session_id', sessionId)
    .neq('status', 'removed')
    .order('position', { ascending: true });
  if (error) throw new Error(`[Supabase] fetchSessionQueue: ${error.message}`);
  return data ?? [];
}

export async function enqueueTrack(
  sessionId: string,
  userId: string,
  track: ProviderTrackInput,
  sourcePlaylistId?: string,
  isCurrent: () => boolean = () => true
): Promise<SessionQueueRow> {
  const db = requireSupabase();
  if (!isCurrent()) throw new Error('Session activity ended.');
  const trackRow = await upsertTrack(track);
  if (!isCurrent()) throw new Error('Session activity ended.');
  const queue = await fetchSessionQueue(sessionId);
  if (!isCurrent()) throw new Error('Session activity ended.');
  const nextPosition =
    queue.reduce((max, item) => Math.max(max, item.position), 0) + 1;
  const { data, error } = await db
    .from('session_queue')
    .insert({
      session_id: sessionId,
      track_id: trackRow.track_id,
      added_by: userId,
      source_playlist_id: sourcePlaylistId ?? null,
      position: nextPosition,
      status: 'queued',
    })
    .select('*')
    .single();
  if (error) throw new Error(`[Supabase] enqueueTrack: ${error.message}`);
  return data;
}

export async function setQueueItemStatus(
  queueItemId: string,
  status: SessionQueueRow['status']
): Promise<void> {
  const db = requireSupabase();
  const patch: Partial<SessionQueueRow> = { status };
  if (status === 'playing' || status === 'played') {
    patch.played_at = new Date().toISOString();
  }
  const { error } = await db
    .from('session_queue')
    .update(patch)
    .eq('queue_item_id', queueItemId);
  if (error) {
    throw new Error(`[Supabase] setQueueItemStatus: ${error.message}`);
  }
}

export async function fetchPlaybackState(
  sessionId: string
): Promise<SessionPlaybackStateRow | null> {
  const db = requireSupabase();
  const { data, error } = await db
    .from('session_playback_state')
    .select('*')
    .eq('session_id', sessionId)
    .maybeSingle();
  if (error) {
    throw new Error(`[Supabase] fetchPlaybackState: ${error.message}`);
  }
  return data;
}

export async function updatePlaybackState(
  sessionId: string,
  patch: Partial<
    Pick<
      SessionPlaybackStateRow,
      'current_item_id' | 'is_playing' | 'position_ms' | 'dj_user_id' | 'duck_for_voice'
    >
  >
): Promise<void> {
  const db = requireSupabase();
  const { error } = await db
    .from('session_playback_state')
    .update({ ...patch, position_updated_at: new Date().toISOString() })
    .eq('session_id', sessionId);
  if (error) {
    throw new Error(`[Supabase] updatePlaybackState: ${error.message}`);
  }
}

export interface QueueEntry {
  item: SessionQueueRow;
  track: TrackRow | null;
}

/** Queue rows for a session with their catalog tracks joined in. */
export async function fetchSessionQueueWithTracks(
  sessionId: string
): Promise<QueueEntry[]> {
  const db = requireSupabase();
  const { data, error } = await db
    .from('session_queue')
    .select('*, track:tracks(*)')
    .eq('session_id', sessionId)
    .neq('status', 'removed')
    .order('position', { ascending: true });
  if (error) {
    throw new Error(`[Supabase] fetchSessionQueueWithTracks: ${error.message}`);
  }
  return (data ?? []).map((row) => {
    const { track, ...item } = row as SessionQueueRow & {
      track: TrackRow | null;
    };
    return { item: item as SessionQueueRow, track: track ?? null };
  });
}

/**
 * Publishes a now-playing track from a device player (the Music Sync
 * tab) into a session's shared queue: finds or creates the queue item
 * for the track, marks the previously playing item played, marks this
 * one playing, and points the shared playback state at it. This is
 * how a song queued on one rider's phone becomes the pack's song.
 */
export async function publishNowPlaying(
  sessionId: string,
  userId: string,
  input: ProviderTrackInput,
  isCurrent: () => boolean = () => true
): Promise<void> {
  if (!isCurrent()) return;
  const trackRow = await upsertTrack(input);
  if (!isCurrent()) return;
  const queue = await fetchSessionQueue(sessionId);
  if (!isCurrent()) return;
  let item = queue.find(
    (q) =>
      q.track_id === trackRow.track_id &&
      (q.status === 'queued' || q.status === 'playing')
  );
  if (!item) {
    item = await enqueueTrack(sessionId, userId, input, undefined, isCurrent);
    if (!isCurrent()) return;
  }
  const previous = queue.find(
    (q) => q.status === 'playing' && q.queue_item_id !== item.queue_item_id
  );
  if (previous) {
    await setQueueItemStatus(previous.queue_item_id, 'played');
    if (!isCurrent()) return;
  }
  if (item.status !== 'playing') {
    await setQueueItemStatus(item.queue_item_id, 'playing');
    if (!isCurrent()) return;
  }
  await updatePlaybackState(sessionId, {
    current_item_id: item.queue_item_id,
    is_playing: true,
    position_ms: 0,
    dj_user_id: userId,
  });
}
