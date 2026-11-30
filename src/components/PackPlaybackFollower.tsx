import { useEffect, useRef } from 'react';
import { useAuth } from '../auth/AuthProvider';
import { useActiveSession } from '../session/ActiveSessionContext';
import {
  fetchPlaybackState,
  fetchSessionQueueWithTracks,
} from '../services/musicDataService';
import { subscribeToTableChanges, supabase } from '../services/supabaseClient';
import { appleMusicProvider } from '../music/providers/AppleMusicProvider';
import type { CanonicalTrack } from '../music/types';

/**
 * Keeps this phone's player in step with the pack's shared playback
 * state while a session is live. Mounted once in the shell, so it
 * works no matter which tab is open and from a cold start.
 *
 * Why it exists: the shared state persists in the database across
 * app restarts, and the ride screen renders it (title, art) while
 * its play button only flips the shared is_playing flag and tries a
 * local resume. After a reopen, nothing had loaded that track into
 * this phone's MusicKit, so the resume had nothing to resume and
 * the button appeared dead. The follower is the actor the button
 * always assumed: when the pack state says playing and the state is
 * fresh (under 10 minutes old), it makes this phone play that
 * track, and when the pack pauses, it pauses this phone if this
 * phone is playing the pack's track.
 *
 * It never publishes, so following cannot steal the DJ seat.
 * The DJ's phone is followed too: after an app restart the DJ's
 * player is just as empty as anyone's, and every play button in
 * the app only flips the shared flag (the ride bar also tries a
 * local resume, which has nothing to resume on an empty player),
 * so this follower is the only actor that ever loads the track
 * back, for the DJ included. One exception: if the DJ is
 * currently playing a different track locally, that deliberate
 * choice wins and the pack track is left alone. Stale state is
 * left alone, so reopening the app hours later does not blast
 * the last ride's song; a play press restamps the state fresh,
 * and the follower picks it up from there.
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

  useEffect(() => {
    if (!sessionId || !userId) return;
    if (sessionStatus === 'completed' || sessionStatus === 'cancelled') {
      return;
    }
    let cancelled = false;
    const runId = ++runRef.current;

    const load = async () => {
      try {
        const state = await fetchPlaybackState(sessionId);
        if (cancelled || runRef.current !== runId) return;
        if (!state?.current_item_id) return;
        const isDj = state.dj_user_id === userId;
        // The startup KitGate has already run the provider's
        // one-time restore, so this read is cached and never
        // triggers a kit load from here. Without a connected
        // account this phone cannot play the pack track anyway.
        const auth = await appleMusicProvider.getAuthState();
        if (cancelled || runRef.current !== runId) return;
        if (!auth.isConnected) return;
        const entries = await fetchSessionQueueWithTracks(sessionId);
        if (cancelled || runRef.current !== runId) return;
        const entry = entries.find(
          (e) => e.item.queue_item_id === state.current_item_id
        );
        const trow = entry?.track ?? null;
        if (!trow) return;
        const resolvable =
          trow.provider === 'apple_music' &&
          !trow.provider_track_id.startsWith('isrc:') &&
          !trow.provider_track_id.startsWith('manual-');
        if (!resolvable) return;
        const snap = await appleMusicProvider.getSnapshot();
        if (cancelled || runRef.current !== runId) return;
        const mine = snap.trackKey === trow.provider_track_id;
        // The DJ deliberately playing something else locally wins
        // over restoring the pack track (see the header comment).
        if (isDj && !mine && snap.isPlaying) return;
        if (!state.is_playing) {
          if (mine && snap.isPlaying) await appleMusicProvider.pause();
          return;
        }
        const fresh =
          Date.now() - Date.parse(state.position_updated_at) < 10 * 60 * 1000;
        if (!fresh) return;
        if (mine && snap.isPlaying) return;
        if (mine) {
          await appleMusicProvider.resume();
          return;
        }
        const track: CanonicalTrack = {
          isrc: '',
          title: trow.title,
          artist: trow.artist,
          album: trow.album ?? undefined,
          artworkUrl: trow.artwork_url ?? undefined,
          durationMs: trow.duration_ms ?? 0,
          bpm: null,
          providerIds: { apple: trow.provider_track_id },
        };
        await appleMusicProvider.playTrack(track, 0);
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
      if (ch && supabase) void supabase.removeChannel(ch);
    };
  }, [sessionId, userId, sessionStatus]);

  return null;
}
