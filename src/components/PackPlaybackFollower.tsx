import { useEffect, useRef } from 'react';
import { useAuth } from '../auth/AuthProvider';
import { useActiveSession } from '../session/ActiveSessionContext';
import {
  fetchPlaybackState,
  fetchSessionQueueWithTracks,
} from '../services/musicDataService';
import type { TrackRow } from '../services/database.types';
import { subscribeToTableChanges, supabase } from '../services/supabaseClient';
import { appleMusicProvider } from '../music/providers/AppleMusicProvider';
import { runSessionAudio } from '../music/sessionAudio';
import type { CanonicalTrack } from '../music/types';

export const PACK_PLAYBACK_FRESHNESS_MS = 10 * 60 * 1000;

export function isPackPlaybackFresh(
  positionUpdatedAt: string | null | undefined
): boolean {
  if (!positionUpdatedAt) return false;
  const updatedAtMs = Date.parse(positionUpdatedAt);
  return (
    Number.isFinite(updatedAtMs) &&
    Date.now() - updatedAtMs < PACK_PLAYBACK_FRESHNESS_MS
  );
}

/**
 * Resolves a shared catalog track row into a playable CanonicalTrack,
 * or null if the track cannot be played directly through Apple Music.
 */
export function resolvablePackTrack(
  trow: TrackRow | null | undefined
): CanonicalTrack | null {
  if (!trow) return null;
  const resolvable =
    trow.provider === 'apple_music' &&
    !trow.provider_track_id.startsWith('isrc:') &&
    !trow.provider_track_id.startsWith('manual-');
  if (!resolvable) return null;
  return {
    isrc: '',
    title: trow.title,
    artist: trow.artist,
    album: trow.album ?? undefined,
    artworkUrl: trow.artwork_url ?? undefined,
    durationMs: trow.duration_ms ?? 0,
    bpm: null,
    providerIds: { apple: trow.provider_track_id },
  };
}

// Tracks when an automatic follow attempt failed (e.g. browser autoplay
// policy blocked playback on cold start before any user gesture). The
// ride screen and Music tab read this so their play/pause toggle shows
// Play instead of Pause while this phone is still silent, letting a
// single Play press start audio immediately.
let blockedSessionId: string | null = null;
const blockedListeners = new Set<() => void>();

function setPackAutoplayBlocked(sessionId: string | null): void {
  if (blockedSessionId === sessionId) return;
  blockedSessionId = sessionId;
  blockedListeners.forEach((cb) => cb());
}

export function isPackAutoplayBlocked(sessionId: string | null | undefined): boolean {
  return Boolean(sessionId && blockedSessionId === sessionId);
}

export function clearPackAutoplayBlocked(sessionId?: string | null): void {
  if (!sessionId || blockedSessionId === sessionId) {
    setPackAutoplayBlocked(null);
  }
}

export function subscribePackAutoplayBlocked(cb: () => void): () => void {
  blockedListeners.add(cb);
  return () => {
    blockedListeners.delete(cb);
  };
}

/**
 * Keeps this phone's player in step with the pack's shared playback
 * state while a session is live. Mounted once in the shell, so it
 * works no matter which tab is open and from a cold start.
 *
 * Why it exists: the shared state persists in the database across
 * app restarts, and the ride screen and Music tab render it (title,
 * art) while their play toggles flip the shared is_playing flag.
 * After a reopen, nothing has loaded that track into MusicKit yet —
 * on the DJ's phone just as much as on a follower's. When the pack
 * state says playing and is fresh (under 10 minutes old), the
 * follower loads and plays that track; when the pack pauses, it
 * pauses this phone if this phone is playing the pack's track.
 *
 * It never publishes playback state, so following cannot steal the
 * DJ seat. If this phone IS the DJ and is already actively playing a
 * different track locally, it leaves that deliberate choice alone.
 * Stale state is left alone, so reopening the app hours later does
 * not blast the last ride's song; a play press restamps the state
 * fresh, and the follower picks it up from there.
 *
 * It also never initiates a MusicKit load: the shell's KitGate
 * runs the provider's one-time restore (and with it the load,
 * whose hidden-process window no live screen should render
 * through) before the shell mounts, and the follower only acts
 * when the provider reports connected.
 */
export default function PackPlaybackFollower() {
  const { user } = useAuth();
  const { activeSession } = useActiveSession();
  const userId = user?.id;
  const sessionId = activeSession?.session_id;
  const sessionStatus = activeSession?.status;
  const runRef = useRef(0);
  const loadSeqRef = useRef(0);

  useEffect(() => {
    if (!sessionId || !userId) {
      clearPackAutoplayBlocked();
      return;
    }
    if (sessionStatus === 'completed' || sessionStatus === 'cancelled') {
      clearPackAutoplayBlocked(sessionId);
      return;
    }
    let cancelled = false;
    const runId = ++runRef.current;

    const load = async () => {
      const loadSeq = ++loadSeqRef.current;
      const isLatest = () =>
        !cancelled && runRef.current === runId && loadSeqRef.current === loadSeq;
      try {
        const state = await fetchPlaybackState(sessionId);
        if (!isLatest()) return;
        if (!state?.current_item_id) {
          clearPackAutoplayBlocked(sessionId);
          return;
        }
        const isDj = state.dj_user_id === userId;
        // The startup KitGate has already run the provider's
        // one-time restore, so this read is cached and never
        // triggers a kit load from here. Without a connected
        // account this phone cannot play the pack track anyway.
        const auth = await appleMusicProvider.getAuthState();
        if (!isLatest()) return;
        if (!auth.isConnected) return;
        const entries = await fetchSessionQueueWithTracks(sessionId);
        if (!isLatest()) return;
        const entry = entries.find(
          (e) => e.item.queue_item_id === state.current_item_id
        );
        const track = resolvablePackTrack(entry?.track);
        const packTrackId = track?.providerIds.apple ?? null;
        if (!track || !packTrackId) return;

        await runSessionAudio(isLatest, async () => {
          const snap = await appleMusicProvider.getSnapshot();
          if (!isLatest()) return;
          // `kind === null` means no active player actually loaded the
          // track (empty after restart, or an earlier playTrack failed
          // before starting), in which case resume() would be a no-op.
          const loaded = Boolean(snap && snap.kind !== null && snap.trackKey);
          const playingLocally = Boolean(snap?.isPlaying);
          const mine = loaded && snap!.trackKey === packTrackId;

          // Guard: if the DJ is currently playing a different track
          // locally, do not override that deliberate choice.
          if (isDj && loaded && !mine && playingLocally) return;

          if (!state.is_playing) {
            clearPackAutoplayBlocked(sessionId);
            if (mine && playingLocally) await appleMusicProvider.pause();
            return;
          }
          if (!isPackPlaybackFresh(state.position_updated_at)) {
            clearPackAutoplayBlocked(sessionId);
            return;
          }
          if (mine && playingLocally) {
            clearPackAutoplayBlocked(sessionId);
            return;
          }
          try {
            if (mine) {
              await appleMusicProvider.resume();
            } else {
              await appleMusicProvider.playTrack(track, 0);
            }
            clearPackAutoplayBlocked(sessionId);
          } catch {
            // Autoplay blocked or transient player error: mark blocked so
            // the UI shows Play instead of Pause and one tap can start it.
            if (isLatest()) setPackAutoplayBlocked(sessionId);
          }
        });
      } catch {
        // Following is best effort: a phone that cannot load the
        // pack track stays silent, and the next state change
        // tries again.
      }
    };

    void load();
    const ch = subscribeToTableChanges('session_playback_state', {
      sessionId,
      onChange: () => void load(),
    });
    return () => {
      cancelled = true;
      clearPackAutoplayBlocked(sessionId);
      if (ch && supabase) void supabase.removeChannel(ch);
    };
  }, [sessionId, userId, sessionStatus]);

  return null;
}
