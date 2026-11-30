/**
 * MUSIC — playback wiring (steps 1-2 of the MUSIC rebuild).
 * Search the Apple Music catalog, play a result, and render it in the
 * Currently Playing card with a live progress bar, plus a local solo
 * queue of the songs still to come. The song that is playing is never
 * in the queue: it leaves the list the moment it starts.
 * Piece three adds saved playlists: the list, create, detail, and Add
 * Songs, all against the same local queue. No DJ, no pack publishing,
 * no session tracking.
 * Step 2 (connect) already lives elsewhere: the header shows the
 * connection status and opens Profile with the connect modal.
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  Image,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { GestureResponderEvent } from 'react-native';
import type { TextInputInstance } from 'react-native';
import { ListPlus, Pause, Play, Search, SkipBack, SkipForward, X } from 'lucide-react-native';

import { appleMusicProvider } from '../music/providers/AppleMusicProvider';
import { runSessionAudio } from '../music/sessionAudio';
import {
  CanonicalTrack,
  PlaybackKind,
  PlaybackSnapshot,
  ProviderError,
} from '../music/types';
import { useAuth } from '../auth/AuthProvider';
import {
  countPlaylistTracks,
  createPlaylist,
  fetchMyPlaylists,
  fetchPlaybackState,
  fetchSessionQueueWithTracks,
  publishNowPlaying,
  setQueueItemStatus,
  updatePlaybackState,
  type ProviderTrackInput,
} from '../services/musicDataService';
import { useActiveSession } from '../session/ActiveSessionContext';
import {
  subscribeToTableChanges,
  supabase,
} from '../services/supabaseClient';
import { fetchProfile } from '../services/profilesService';
import type { PlaylistRow } from '../services/database.types';
import PlaylistDetailScreen from './PlaylistDetailScreen';
import PlaylistCreateScreen from './PlaylistCreateScreen';
import AddSongsScreen from './AddSongsScreen';

function formatTime(ms: number | null | undefined): string {
  if (!ms || ms < 0) return '0:00';
  const s = Math.floor(ms / 1000);
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${rem < 10 ? '0' : ''}${rem}`;
}

const KIND_LABELS: Record<PlaybackKind, string> = {
  remote: 'Full track · Apple Music',
  preview: 'Preview · 30s, playing in this app',
  musickit: 'Full track · Apple Music (web)',
};

/** Identity for dedup and row keys: the same key the result rows use. */
const trackKey = (track: CanonicalTrack) =>
  track.providerIds.apple ?? track.isrc ?? track.title;

type MusicView =
  | { kind: 'home' }
  | { kind: 'detail'; playlist: PlaylistRow }
  | { kind: 'create' }
  | { kind: 'addSongs'; playlist: PlaylistRow };

export default function MusicScreen({
  onOpenMusicAccount,
  isActive,
}: {
  onOpenMusicAccount: () => void;
  isActive: boolean;
}) {
  const [currTrack, setCurrTrack] = useState<CanonicalTrack | null>(null);
  const [currSnapshot, setCurrSnapshot] = useState<PlaybackSnapshot | null>(null);

  // Connection status for the header button. Re-read whenever this tab
  // becomes active, so a connect / disconnect done in Profile shows up
  // as soon as you come back here.
  const [appleConnected, setAppleConnected] = useState(false);
  useEffect(() => {
    if (!isActive) return;
    let live = true;
    appleMusicProvider
      .getAuthState()
      .then((s) => {
        if (live) setAppleConnected(!!s.isConnected);
      })
      .catch(() => {})
      .finally(() => {
        if (live) setAuthReady(true);
      });
    return () => {
      live = false;
    };
  }, [isActive]);

  // --- search + play + local queue (solo; no DJ, no pack publishing) ---
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<CanonicalTrack[]>([]);
  // The local queue: the songs still to come, in order. The song that
  // is playing is never in it.
  const [queue, setQueue] = useState<CanonicalTrack[]>([]);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [barWidth, setBarWidth] = useState(260);

  // --- saved playlists (piece three) ---
  const { user } = useAuth();
  const userId = user?.id;
  const { activeSession } = useActiveSession();
  const [packNote, setPackNote] = useState<string | null>(null);
  const lastPublishedRef = useRef<string | null>(null);
  const [packNow, setPackNow] = useState<{
    track: CanonicalTrack;
    itemId: string;
    isPlaying: boolean;
    djName: string | null;
    djId: string | null;
    resolvable: boolean;
  } | null>(null);
  const suppressPublishKeyRef = useRef<string | null>(null);
  const followedRef = useRef<{ itemId: string; isPlaying: boolean } | null>(
    null
  );
  const [view, setView] = useState<MusicView>({ kind: 'home' });
  const [playlists, setPlaylists] = useState<PlaylistRow[]>([]);
  const [playlistCounts, setPlaylistCounts] = useState<Record<string, number>>(
    {}
  );
  const [playlistsLoading, setPlaylistsLoading] = useState(false);
  // True once getAuthState() has settled. The playlist fetch waits for
  // it: on web, getAuthState() loads MusicKit, which hides the Expo
  // `process` global while it configures, and a setState landing in
  // that window crashes NativeWind's wrap-jsx reading process.env.
  const [authReady, setAuthReady] = useState(false);

  // runSessionAudio serializes native audio commands; here "current"
  // just means this screen is still mounted.
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Load the user's playlists on mount, and again whenever the home
  // view comes back (a create / rename / delete may have changed it).
  useEffect(() => {
    if (!userId || view.kind !== 'home' || !authReady) return;
    let live = true;
    setPlaylistsLoading(true);
    (async () => {
      try {
        const rows = await fetchMyPlaylists(userId);
        if (!live) return;
        setPlaylists(rows);
        const counts: Record<string, number> = {};
        for (const row of rows) {
          try {
            counts[row.playlist_id] = await countPlaylistTracks(row.playlist_id);
          } catch {
            counts[row.playlist_id] = 0;
          }
        }
        if (live) setPlaylistCounts(counts);
      } catch {
        // The list stays empty; the empty state covers it.
      } finally {
        if (live) setPlaylistsLoading(false);
      }
    })();
    return () => {
      live = false;
    };
  }, [userId, view.kind, authReady]);

  // Search field ref, so clearing can hand the keyboard straight back.
  const inputRef = useRef<TextInputInstance>(null);

  /** Typing the query back to empty clears the results the same way. */
  const handleChangeQuery = (text: string) => {
    setQuery(text);
    if (text === '') {
      setResults([]);
      setError(null);
    }
  };

  /** Clear the query, the results, and any error. Playback is untouched. */
  const handleClearSearch = () => {
    setQuery('');
    setResults([]);
    setError(null);
    inputRef.current?.focus();
  };

  const handleSearch = async () => {
    const q = query.trim();
    if (!q) return;
    setSearching(true);
    setError(null);
    try {
      const found = await appleMusicProvider.search(q, 15);
      setResults(found);
      if (found.length === 0) {
        setError('No songs found for that search.');
      }
    } catch (err) {
      setResults([]);
      setError(
        err instanceof ProviderError || err instanceof Error
          ? err.message
          : 'Search failed.'
      );
    } finally {
      setSearching(false);
    }
  };

  // Pack publishing: in a session, what this rider plays is what
  // the pack hears. The shared playback state is what the NOW
  // screens read, so publishing here is what makes their music
  // widgets move. With no session this stays a solo player and
  // nothing is published. Publish failures surface as a note under
  // the player instead of failing silently.
  const publishToPack = (track: CanonicalTrack) => {
    const sessionId = activeSession?.session_id;
    if (!sessionId || !userId) return;
    const providerTrackId =
      track.providerIds.apple ??
      (track.isrc ? `isrc:${track.isrc}` : `manual-${Date.now()}`);
    const key = `${sessionId}:${providerTrackId}`;
    if (suppressPublishKeyRef.current === key) {
      suppressPublishKeyRef.current = null;
      return;
    }
    if (lastPublishedRef.current === key) return;
    lastPublishedRef.current = key;
    const input: ProviderTrackInput = {
      provider: 'apple_music',
      providerTrackId,
      title: track.title,
      artist: track.artist,
      album: track.album,
      durationMs: track.durationMs,
      artworkUrl: track.artworkUrl,
    };
    void publishNowPlaying(sessionId, userId, input, () => mountedRef.current)
      .then(() => {
        if (mountedRef.current)
          setPackNote(`Playing for the pack: ${track.title}`);
      })
      .catch((err: unknown) => {
        lastPublishedRef.current = null;
        if (mountedRef.current) {
          setPackNote(
            `Pack sync: ${err instanceof Error ? err.message : 'could not publish that track.'}`
          );
        }
      });
  };

  const playTrack = async (track: CanonicalTrack) => {
    if (!mountedRef.current) return;
    setBusy(true);
    setError(null);
    try {
      await runSessionAudio(
        () => mountedRef.current,
        async () => {
          await appleMusicProvider.playTrack(track, 0);
          if (!mountedRef.current) return;
          setCurrTrack(track);
          publishToPack(track);
          // The song that starts playing leaves the queue: the queue
          // holds only the songs still to come, in order.
          setQueue((prev) => prev.filter((t) => trackKey(t) !== trackKey(track)));
          const snap = await appleMusicProvider.getSnapshot();
          if (mountedRef.current) setCurrSnapshot(snap);
        }
      );
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : 'That track could not be played.');
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  /** Append to the end of the queue. No duplicates, and the song that is
   * playing cannot be queued. Queuing from an empty queue with nothing
   * playing starts it right away. */
  const enqueue = (track: CanonicalTrack) => {
    const key = trackKey(track);
    if (currTrack && trackKey(currTrack) === key) return;
    if (queue.some((t) => trackKey(t) === key)) return;
    if (queue.length === 0 && !currTrack) {
      void playTrack(track);
      return;
    }
    setQueue([...queue, track]);
  };

  /** Insert tracks right after the song playing now, keeping the rest
   * of the queue behind them. Tracks already queued or playing are
   * skipped, never duplicated — including a track that appears twice
   * in the list being inserted. */
  const insertAfterCurrent = (tracks: CanonicalTrack[]) => {
    const seen = new Set(queue.map(trackKey));
    if (currTrack) seen.add(trackKey(currTrack));
    const fresh: CanonicalTrack[] = [];
    for (const t of tracks) {
      const key = trackKey(t);
      if (!seen.has(key)) {
        seen.add(key);
        fresh.push(t);
      }
    }
    if (fresh.length > 0) setQueue([...fresh, ...queue]);
  };

  /** Play a playlist from the top: the first track plays now, the rest
   * go right after it, and the existing queue stays behind them. */
  const playAll = (tracks: CanonicalTrack[]) => {
    if (tracks.length === 0) return;
    const [first, ...rest] = tracks;
    insertAfterCurrent(rest);
    void playTrack(first);
  };

  /** Insert a whole playlist after the song playing now. When nothing
   * is playing, the first song starts now instead of only ordering. */
  const playNextAll = (tracks: CanonicalTrack[]) => {
    if (tracks.length === 0) return;
    if (!currTrack) {
      void playAll(tracks);
      return;
    }
    insertAfterCurrent(tracks);
  };

  /** Append a whole playlist to the end of the queue. When nothing is
   * playing, the first song starts now and the rest append behind it. */
  const queueAll = (tracks: CanonicalTrack[]) => {
    if (tracks.length === 0) return;
    if (!currTrack) {
      const [first, ...rest] = tracks;
      const seen = new Set(queue.map(trackKey));
      seen.add(trackKey(first));
      const fresh: CanonicalTrack[] = [];
      for (const t of rest) {
        const key = trackKey(t);
        if (!seen.has(key)) {
          seen.add(key);
          fresh.push(t);
        }
      }
      if (fresh.length > 0) setQueue([...queue, ...fresh]);
      void playTrack(first);
      return;
    }
    const seen = new Set(queue.map(trackKey));
    seen.add(trackKey(currTrack));
    const fresh: CanonicalTrack[] = [];
    for (const t of tracks) {
      const key = trackKey(t);
      if (!seen.has(key)) {
        seen.add(key);
        fresh.push(t);
      }
    }
    if (fresh.length > 0) setQueue([...queue, ...fresh]);
  };

  /** Insert one song after the song playing now. When nothing is
   * playing, it starts now. */
  const playNext = (track: CanonicalTrack) => {
    if (!currTrack) {
      void playTrack(track);
      return;
    }
    insertAfterCurrent([track]);
  };

  /** Remove one song from the queue. Playback is never touched: the
   * song playing now is never in the queue. */
  const removeFromQueue = (track: CanonicalTrack) => {
    setQueue((prev) => prev.filter((q) => trackKey(q) !== trackKey(track)));
  };

  /** Empty the queue. Playback is never touched. */
  const clearQueue = () => {
    setQueue([]);
  };

  /** Create a playlist, then open its detail so songs can be added. */
  const handleCreatePlaylist = async (name: string) => {
    if (!userId) throw new Error('Sign in to create a playlist.');
    const row = await createPlaylist(userId, { name });
    setView({ kind: 'detail', playlist: row });
  };

  /** Keep the open detail's title in step after an inline rename. */
  const handleRenamePlaylist = (name: string) => {
    setView((prev) =>
      prev.kind === 'detail'
        ? { kind: 'detail', playlist: { ...prev.playlist, name } }
        : prev
    );
  };

  /** After a delete, back to home; the list refetches on arrival. */
  const handleDeletePlaylist = () => {
    setView({ kind: 'home' });
  };

  const playTrackRef = useRef(playTrack);
  useEffect(() => {
    playTrackRef.current = playTrack;
  });

  // Following the pack: the shared playback state is the ride's
  // truth, and this tab is the phone that can actually play audio.
  // When someone else is DJ, mirror them: play what they play,
  // resume and pause with the shared flag. The ride screen's play
  // button only flips that flag (plus a best-effort local resume),
  // so a mounted Music tab is what makes the button do something.
  // Autoplay follows fresh state only (under 10 minutes old, the
  // rule the old deck used); older state is displayed, not chased,
  // so reopening the app does not blast a previous ride's song.
  useEffect(() => {
    const sessionId = activeSession?.session_id;
    if (!sessionId || !userId) {
      setPackNow(null);
      followedRef.current = null;
      return;
    }
    let cancelled = false;
    const load = async () => {
      try {
        const state = await fetchPlaybackState(sessionId);
        if (cancelled) return;
        if (!state?.current_item_id) {
          setPackNow(null);
          followedRef.current = null;
          return;
        }
        const entries = await fetchSessionQueueWithTracks(sessionId);
        if (cancelled) return;
        const entry = entries.find(
          (e) => e.item.queue_item_id === state.current_item_id
        );
        const trow = entry?.track ?? null;
        if (!trow) {
          setPackNow(null);
          return;
        }
        let djName: string | null = null;
        if (state.dj_user_id) {
          const dj = await fetchProfile(state.dj_user_id).catch(() => null);
          djName = dj?.username ?? null;
        }
        if (cancelled) return;
        const resolvable =
          trow.provider === 'apple_music' &&
          !trow.provider_track_id.startsWith('isrc:') &&
          !trow.provider_track_id.startsWith('manual-');
        const track: CanonicalTrack = {
          isrc: '',
          title: trow.title,
          artist: trow.artist,
          album: trow.album ?? undefined,
          artworkUrl: trow.artwork_url ?? undefined,
          durationMs: trow.duration_ms ?? 0,
          bpm: null,
          providerIds: resolvable ? { apple: trow.provider_track_id } : {},
        };
        setPackNow({
          track,
          itemId: state.current_item_id,
          isPlaying: state.is_playing,
          djName,
          djId: state.dj_user_id,
          resolvable,
        });
        const prev = followedRef.current;
        followedRef.current = {
          itemId: state.current_item_id,
          isPlaying: state.is_playing,
        };
        const fresh =
          Date.now() - Date.parse(state.position_updated_at) < 10 * 60 * 1000;
        if (!fresh || state.dj_user_id === userId || !resolvable) return;
        const itemChanged = !prev || prev.itemId !== state.current_item_id;
        const playFlipped =
          !!prev &&
          prev.itemId === state.current_item_id &&
          !prev.isPlaying &&
          state.is_playing;
        const pauseFlipped =
          !!prev &&
          prev.itemId === state.current_item_id &&
          prev.isPlaying &&
          !state.is_playing;
        if (state.is_playing && itemChanged) {
          suppressPublishKeyRef.current = `${sessionId}:${trow.provider_track_id}`;
          void playTrackRef.current(track);
          if (mountedRef.current) {
            setPackNote(`Following the pack: ${track.title}`);
          }
        } else if (state.is_playing && playFlipped) {
          void runSessionAudio(
            () => mountedRef.current,
            async () => {
              await appleMusicProvider.resume();
              const snap = await appleMusicProvider.getSnapshot();
              if (mountedRef.current) setCurrSnapshot(snap);
            }
          ).catch(() => {});
        } else if (!state.is_playing && pauseFlipped) {
          void runSessionAudio(
            () => mountedRef.current,
            async () => {
              await appleMusicProvider.pause();
              const snap = await appleMusicProvider.getSnapshot();
              if (mountedRef.current) setCurrSnapshot(snap);
            }
          ).catch(() => {});
        }
      } catch {
        // Pack display is best effort; solo playback is unaffected.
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
  }, [activeSession?.session_id, userId]);

  // Snapshot polling while something is loaded: the position comes from
  // the player, not the track — CanonicalTrack has no timestamp.
  useEffect(() => {
    if (!currTrack) return;
    let cancelled = false;
    const tick = async () => {
      try {
        const snap = await appleMusicProvider.getSnapshot();
        if (!cancelled) setCurrSnapshot(snap);
      } catch {
        // A failed poll is not fatal; the next one retries.
      }
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [currTrack]);

  // Auto-advance to the next song in the queue when a track ends.
  // When the queue runs out, playback stops — it never falls back
  // to the search results.
  useEffect(() => {
    const unsub = appleMusicProvider.onTrackEnded(() => {
      if (queue.length > 0) {
        void playTrackRef.current(queue[0]);
      }
    });
    return unsub;
  }, [queue]);

  // Controls for the pack card, shown when the pack has a current
  // track but nothing is loaded on this phone (a stale state after a
  // restart is the common case). Play and pause drive the shared
  // playback state like the ride screen's music bar does, and play
  // also starts the track locally so this phone hears it. Skip
  // advances the shared queue, preserving the current DJ; followers
  // chase the new item through their own subscriptions.
  const handlePackToggle = async () => {
    if (!packNow || !activeSession || !userId) return;
    const sessionId = activeSession.session_id;
    const dj = packNow.djId ?? userId;
    try {
      if (packNow.isPlaying) {
        await updatePlaybackState(sessionId, {
          is_playing: false,
          dj_user_id: dj,
        });
        await runSessionAudio(
          () => mountedRef.current,
          async () => {
            await appleMusicProvider.pause();
            const snap = await appleMusicProvider.getSnapshot();
            if (mountedRef.current) setCurrSnapshot(snap);
          }
        ).catch(() => {});
        if (mountedRef.current) setPackNote('Paused for the pack');
      } else {
        await updatePlaybackState(sessionId, {
          is_playing: true,
          dj_user_id: dj,
        });
        if (packNow.resolvable) {
          const providerId = packNow.track.providerIds.apple;
          if (providerId) {
            suppressPublishKeyRef.current = `${sessionId}:${providerId}`;
          }
          await playTrackRef.current(packNow.track);
        }
        if (mountedRef.current) setPackNote('Playing for the pack');
      }
    } catch (e) {
      if (mountedRef.current) {
        setPackNote(
          `Pack control failed: ${e instanceof Error ? e.message : String(e)}`
        );
      }
    }
  };

  const handlePackSkip = async () => {
    if (!packNow || !activeSession || !userId) return;
    const sessionId = activeSession.session_id;
    try {
      const entries = await fetchSessionQueueWithTracks(sessionId);
      const next = entries.find((e) => e.item.status === 'queued');
      if (!next) {
        if (mountedRef.current) setPackNote('Nothing else is queued.');
        return;
      }
      if (packNow.itemId) {
        await setQueueItemStatus(packNow.itemId, 'played');
      }
      await setQueueItemStatus(next.item.queue_item_id, 'playing');
      await updatePlaybackState(sessionId, {
        current_item_id: next.item.queue_item_id,
        is_playing: true,
        position_ms: 0,
        dj_user_id: packNow.djId ?? userId,
      });
      if (mountedRef.current) {
        setPackNote(`Up next: ${next.track?.title ?? 'queued track'}`);
      }
    } catch (e) {
      if (mountedRef.current) {
        setPackNote(
          `Skip failed: ${e instanceof Error ? e.message : String(e)}`
        );
      }
    }
  };

  const handleToggle = async () => {
    if (!currTrack) return;
    const playing = currSnapshot?.isPlaying ?? false;
    try {
      await runSessionAudio(
        () => mountedRef.current,
        async () => {
          if (playing) {
            await appleMusicProvider.pause();
          } else {
            await appleMusicProvider.resume();
          }
          if (!mountedRef.current) return;
          const snap = await appleMusicProvider.getSnapshot();
          if (mountedRef.current) setCurrSnapshot(snap);
          if (activeSession && userId) {
            void updatePlaybackState(activeSession.session_id, {
              is_playing: !playing,
              dj_user_id: userId,
            })
              .then(() => {
                if (mountedRef.current) {
                  setPackNote(
                    playing ? 'Paused for the pack' : 'Resumed for the pack'
                  );
                }
              })
              .catch((err: unknown) => {
                if (mountedRef.current) {
                  setPackNote(
                    `Pack sync: ${err instanceof Error ? err.message : 'could not mirror that to the pack.'}`
                  );
                }
              });
          }
        }
      );
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : 'Playback failed.');
      }
    }
  };

  // SkipForward plays the next song in the queue (nothing happens when
  // the queue is empty). SkipBack only restarts the current song.
  const handleSkip = (dir: 1 | -1) => {
    if (dir === 1) {
      if (queue.length > 0) void playTrack(queue[0]);
      return;
    }
    if (!currTrack) return;
    void appleMusicProvider
      .seek(0)
      .then(() => appleMusicProvider.getSnapshot().then(setCurrSnapshot).catch(() => {}))
      .catch(() => {});
  };

  const handleSeek = (e: GestureResponderEvent) => {
    const duration = currSnapshot?.durationMs ?? currTrack?.durationMs ?? 0;
    if (!duration || !currTrack) return;
    const ratio = Math.min(1, Math.max(0, e.nativeEvent.locationX / barWidth));
    void appleMusicProvider
      .seek(Math.round(ratio * duration))
      .then(() => appleMusicProvider.getSnapshot().then(setCurrSnapshot).catch(() => {}))
      .catch(() => {});
  };

  const positionMs = currSnapshot?.positionMs ?? 0;
  const durationMs = currSnapshot?.durationMs ?? currTrack?.durationMs ?? 0;
  const progress = durationMs > 0 ? Math.min(1, positionMs / durationMs) : 0;
  const kindLabel = currSnapshot?.kind ? KIND_LABELS[currSnapshot.kind] : null;

  return (
    <ScrollView
      className="flex-1 bg-ink"
      contentContainerClassName="grow gap-4 px-4 py-4"
      keyboardShouldPersistTaps="handled"
    >
      <View className="h-8 flex-row items-center justify-between">
        <Text className="font-mono text-[16px] tracking-[2px] text-muted">MUSIC</Text>
        <Pressable
          onPress={onOpenMusicAccount}
          className="flex-row items-center gap-1"
          accessibilityRole="button"
          accessibilityLabel={appleConnected ? 'Apple Music connected. Tap to open account settings.' : 'Apple Music disconnected. Tap to open account settings.'}
        >
          <Text className={`text-[13px] font-semibold ${appleConnected ? 'text-accent' : 'text-danger'}`}>
            {appleConnected ? '✓ Apple Music connected' : '✕ Apple Music disconnected'}
          </Text>
          <Text className="text-[13px] text-muted">›</Text>
        </Pressable>
      </View>
      {view.kind === 'detail' ? (
        <PlaylistDetailScreen
          playlist={view.playlist}
          onBack={() => setView({ kind: 'home' })}
          onAddSongs={() => setView({ kind: 'addSongs', playlist: view.playlist })}
          onPlayTrack={(track) => void playTrack(track)}
          onPlayAll={playAll}
          onPlayNextAll={playNextAll}
          onQueueAll={queueAll}
          onPlayNext={playNext}
          onEnqueue={enqueue}
          onRename={handleRenamePlaylist}
          onDeletePlaylist={handleDeletePlaylist}
        />
      ) : view.kind === 'create' ? (
        <PlaylistCreateScreen
          onBack={() => setView({ kind: 'home' })}
          onCreate={handleCreatePlaylist}
        />
      ) : view.kind === 'addSongs' ? (
        <AddSongsScreen
          playlist={view.playlist}
          onBack={() => setView({ kind: 'detail', playlist: view.playlist })}
          onPreview={(track) => void playTrack(track)}
        />
      ) : (
        <>
      <View className="rounded-2xl bg-panel border border-line p-5">
        <Text className="font-mono text-[12px] font-bold text-volt">CURRENTLY PLAYING</Text>
        {!currTrack && packNow ? (
          <View className="mt-3">
            <View className="flex-row items-center gap-3">
              {packNow.track.artworkUrl ? (
                <Image
                  source={{ uri: packNow.track.artworkUrl }}
                  className="h-16 w-16 rounded-xl"
                />
              ) : null}
              <View className="shrink">
                <Text className="text-[16px] font-bold text-fog">
                  {packNow.track.title}
                </Text>
                <Text className="text-[13px] text-muted">
                  {packNow.track.artist}
                </Text>
                <Text className="mt-0.5 font-mono text-[10px] tracking-[1px] text-accent">
                  PACK{packNow.djName ? ` · DJ @${packNow.djName}` : ''}
                  {packNow.isPlaying ? '' : ' · PAUSED'}
                </Text>
              </View>
            </View>
            {packNow.resolvable ? (
              <View className="mt-3 flex-row items-center justify-center gap-8">
                <Pressable
                  onPress={() => void handlePackToggle()}
                  className="h-12 w-12 items-center justify-center rounded-full bg-volt"
                  accessibilityLabel={packNow.isPlaying ? 'Pause the pack' : 'Play for the pack'}
                >
                  {packNow.isPlaying ? (
                    <Pause size={22} color="#0A0C10" />
                  ) : (
                    <Play size={22} color="#0A0C10" />
                  )}
                </Pressable>
                <Pressable
                  onPress={() => void handlePackSkip()}
                  className="p-2"
                  accessibilityLabel="Skip to next in pack queue"
                >
                  <SkipForward size={22} color="#E8ECF1" />
                </Pressable>
              </View>
            ) : (
              <Text className="mt-2 text-[12px] leading-5 text-muted">
                Added by hand, so this phone cannot play it.
              </Text>
            )}
          </View>
        ) : !currTrack ? (
          <View className="h-16 items-center justify-center">
            <Text className="text-muted">No music currently playing, pick a song to start</Text>
          </View>
        ) : (
          <View className="mt-3">
            <View className="flex-row items-center gap-3">
              {currTrack.artworkUrl ? (
                <Image source={{ uri: currTrack.artworkUrl }} className="h-16 w-16 rounded-xl" />
              ) : (
                <View className="h-16 w-16 items-center justify-center rounded-xl bg-panel2">
                  <Text className="text-[24px] text-muted">♪</Text>
                </View>
              )}
              <View className="flex-1">
                <Text className="text-[16px] font-bold text-fog" numberOfLines={1}>
                  {currTrack.title}
                </Text>
                <Text className="mt-0.5 text-[14px] text-muted" numberOfLines={1}>
                  {currTrack.artist}
                </Text>
                {kindLabel ? (
                  <Text className="mt-0.5 text-[12px] text-muted">{kindLabel}</Text>
                ) : null}
              </View>
            </View>
            <Pressable onPress={handleSeek} className="mt-4">
              <View
                className="h-2 overflow-hidden rounded-full bg-panel2"
                onLayout={(e) => setBarWidth(e.nativeEvent.layout.width)}
              >
                <View className="h-full rounded-full bg-volt" style={{ width: `${progress * 100}%` }} />
              </View>
            </Pressable>
            <View className="mt-1.5 flex-row items-center justify-between">
              <Text className="font-mono text-[12px] text-muted">{formatTime(positionMs)}</Text>
              <Text className="font-mono text-[12px] text-muted">{formatTime(durationMs)}</Text>
            </View>
            <View className="mt-3 flex-row items-center justify-center gap-8">
              <Pressable
                onPress={() => handleSkip(-1)}
                disabled={!currTrack}
                className="p-2"
                accessibilityLabel="Previous"
              >
                <SkipBack size={22} color={!currTrack ? '#8A93A6' : '#E8ECF1'} />
              </Pressable>
              <Pressable
                onPress={handleToggle}
                disabled={busy}
                className="h-12 w-12 items-center justify-center rounded-full bg-volt"
                accessibilityLabel={currSnapshot?.isPlaying ? 'Pause' : 'Play'}
              >
                {currSnapshot?.isPlaying ? (
                  <Pause size={22} color="#0A0C10" />
                ) : (
                  <Play size={22} color="#0A0C10" />
                )}
              </Pressable>
              <Pressable
                onPress={() => handleSkip(1)}
                disabled={queue.length === 0}
                className="p-2"
                accessibilityLabel="Next"
              >
                <SkipForward
                  size={22}
                  color={queue.length === 0 ? '#8A93A6' : '#E8ECF1'}
                />
              </Pressable>
            </View>
          </View>
        )}
        {packNote ? (
          <Text className="mt-3 text-[12px] leading-5 text-muted">{packNote}</Text>
        ) : null}
        {queue.length > 0 ? (
          <>
            <View className="mt-4 h-px bg-line" />
            <View className="mt-4 flex-row items-center justify-between">
              <Text className="font-mono text-[12px] font-bold text-volt">QUEUE</Text>
              <Pressable
                onPress={clearQueue}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Clear queue"
              >
                <Text className="text-[12px] font-semibold text-muted">Clear All</Text>
              </Pressable>
            </View>
            <View className="mt-2">
              {queue.map((track) => {
                return (
                  <Pressable
                    key={trackKey(track)}
                    onPress={() => void playTrack(track)}
                    disabled={busy}
                    className="flex-row items-center gap-3 rounded-xl py-2.5"
                  >
                    {track.artworkUrl ? (
                      <Image source={{ uri: track.artworkUrl }} className="h-12 w-12 rounded-lg" />
                    ) : (
                      <View className="h-12 w-12 items-center justify-center rounded-lg bg-panel2">
                        <Text className="text-[18px] text-muted">♪</Text>
                      </View>
                    )}
                    <View className="flex-1">
                      <Text className="text-[15px] font-semibold text-fog" numberOfLines={1}>
                        {track.title}
                      </Text>
                      <Text className="text-[13px] text-muted" numberOfLines={1}>
                        {track.artist}
                      </Text>
                    </View>
                    <Pressable
                      onPress={() => removeFromQueue(track)}
                      className="p-2"
                      accessibilityRole="button"
                      accessibilityLabel={`Remove ${track.title} from queue`}
                    >
                      <X size={20} color="#8A93A6" />
                    </Pressable>
                  </Pressable>
                );
              })}
            </View>
          </>
        ) : null}
      </View>
      <View className="flex-row items-center gap-2 rounded-2xl border border-line bg-panel2 px-3 py-2.5">
        <Search size={18} color="#8A93A6" />
        <TextInput
          ref={inputRef}
          className="min-w-0 flex-1 text-[14px] text-fog"
          placeholder="Search Apple Music (song or artist)..."
          value={query}
          onChangeText={handleChangeQuery}
          onSubmitEditing={handleSearch}
          returnKeyType="search"
          autoCapitalize="none"
          autoCorrect={false}
        />
        {query.length > 0 ? (
          <Pressable
            onPress={handleClearSearch}
            className="h-7 w-7 items-center justify-center rounded-full bg-accent"
            accessibilityRole="button"
            accessibilityLabel="Clear search"
          >
            <X size={16} color="#0A0C10" />
          </Pressable>
        ) : null}
      </View>
      {searching ? <Text className="text-[13px] text-muted">Searching…</Text> : null}
      {error ? <Text className="text-[13px] leading-5 text-danger">{error}</Text> : null}
      {results.length > 0 ? (
        <View className="rounded-2xl bg-panel border border-line p-2">
          <Text className="px-3 pb-1 pt-2 font-mono text-[12px] font-bold text-accent">
            RESULTS
          </Text>
          {results.map((track, index) => {
            const inQueue =
              queue.some((t) => trackKey(t) === trackKey(track)) ||
              (currTrack ? trackKey(currTrack) === trackKey(track) : false);
            return (
              <Pressable
                key={`${trackKey(track)}-${index}`}
                onPress={() => void playTrack(track)}
                disabled={busy}
                className="flex-row items-center gap-3 rounded-xl px-3 py-2.5"
              >
                {track.artworkUrl ? (
                  <Image source={{ uri: track.artworkUrl }} className="h-12 w-12 rounded-lg" />
                ) : (
                  <View className="h-12 w-12 items-center justify-center rounded-lg bg-panel2">
                    <Text className="text-[18px] text-muted">♪</Text>
                  </View>
                )}
                <View className="flex-1">
                  <Text className="text-[15px] font-semibold text-fog" numberOfLines={1}>
                    {track.title}
                  </Text>
                  <Text className="text-[13px] text-muted" numberOfLines={1}>
                    {track.artist}
                  </Text>
                </View>
                <Pressable
                  onPress={() => enqueue(track)}
                  disabled={busy}
                  className="p-2"
                  accessibilityRole="button"
                  accessibilityLabel={inQueue ? 'Already in queue' : 'Add to queue'}
                >
                  <ListPlus size={20} color={inQueue ? '#8A93A6' : '#E8ECF1'} />
                </Pressable>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      <View className="rounded-2xl bg-panel border border-line p-5">
        <Text className="font-mono text-[12px] font-bold text-accent">SAVED PLAYLISTS</Text>
        {playlistsLoading ? (
          <View className="items-center justify-center py-4">
            <Text className="text-muted">Loading playlists…</Text>
          </View>
        ) : playlists.length === 0 ? (
          <View className="h-16 items-center justify-center">
            <Text className="text-muted">No saved playlists, create one to get started</Text>
          </View>
        ) : (
          <View className="mt-2">
            {playlists.map((playlist) => {
              const count = playlistCounts[playlist.playlist_id] ?? 0;
              return (
                <Pressable
                  key={playlist.playlist_id}
                  onPress={() => setView({ kind: 'detail', playlist })}
                  className="flex-row items-center gap-3 rounded-xl py-2.5"
                >
                  <View className="flex-1">
                    <Text className="text-[15px] font-semibold text-fog" numberOfLines={1}>
                      {playlist.name}
                    </Text>
                    <Text className="text-[13px] text-muted">
                      {count} {count === 1 ? 'song' : 'songs'}
                    </Text>
                  </View>
                  <Text className="text-[16px] text-muted">›</Text>
                </Pressable>
              );
            })}
          </View>
        )}
      </View>
      <Pressable
        onPress={() => setView({ kind: 'create' })}
        className="items-center rounded-2xl bg-ink border border-line p-5"
      >
        <Text className="text-[14px] text-fog font-semibold">+ Create Playlist</Text>
      </Pressable>
        </>
      )}
    </ScrollView>
  );
}
