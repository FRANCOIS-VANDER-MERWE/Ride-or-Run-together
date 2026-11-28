/**
 * MUSIC — playback wiring (steps 1-2 of the MUSIC rebuild).
 * Search the Apple Music catalog, play a result, and render it in the
 * Currently Playing card with a live progress bar. Solo only for now:
 * no queue, no DJ, no pack publishing, no session tracking.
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
import { Pause, Play, Search, SkipBack, SkipForward, X } from 'lucide-react-native';

import { appleMusicProvider } from '../music/providers/AppleMusicProvider';
import { runSessionAudio } from '../music/sessionAudio';
import {
  CanonicalTrack,
  PlaybackKind,
  PlaybackSnapshot,
  ProviderError,
} from '../music/types';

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
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [isActive]);

  // --- search + play (solo; no queue, no DJ, no pack publishing) ---
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<CanonicalTrack[]>([]);
  const [currentResultIndex, setCurrentResultIndex] = useState(-1);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [barWidth, setBarWidth] = useState(260);

  // runSessionAudio serializes native audio commands; here "current"
  // just means this screen is still mounted.
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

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

  const playTrack = async (track: CanonicalTrack, index: number) => {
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
          setCurrentResultIndex(index);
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

  const playTrackRef = useRef(playTrack);
  useEffect(() => {
    playTrackRef.current = playTrack;
  });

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

  // Auto-advance within your own search results when a track ends.
  // Results-only, not the shared queue — the queue does not exist yet.
  useEffect(() => {
    const unsub = appleMusicProvider.onTrackEnded(() => {
      if (currentResultIndex >= 0 && currentResultIndex < results.length - 1) {
        void playTrackRef.current(results[currentResultIndex + 1], currentResultIndex + 1);
      }
    });
    return unsub;
  }, [results, currentResultIndex]);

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
        }
      );
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : 'Playback failed.');
      }
    }
  };

  const handleSkip = (dir: 1 | -1) => {
    const next = currentResultIndex + dir;
    if (next >= 0 && next < results.length) {
      void playTrack(results[next], next);
    }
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
      <View className="rounded-2xl bg-panel border border-line p-5">
        <Text className="font-mono text-[12px] font-bold text-volt">CURRENTLY PLAYING</Text>
        {!currTrack ? (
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
                disabled={currentResultIndex <= 0}
                className="p-2"
                accessibilityLabel="Previous"
              >
                <SkipBack size={22} color={currentResultIndex <= 0 ? '#8A93A6' : '#E8ECF1'} />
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
                disabled={currentResultIndex < 0 || currentResultIndex >= results.length - 1}
                className="p-2"
                accessibilityLabel="Next"
              >
                <SkipForward
                  size={22}
                  color={currentResultIndex < 0 || currentResultIndex >= results.length - 1 ? '#8A93A6' : '#E8ECF1'}
                />
              </Pressable>
            </View>
          </View>
        )}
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
            return (
              <Pressable
                key={`${track.providerIds.apple ?? track.isrc ?? track.title}-${index}`}
                onPress={() => void playTrack(track, index)}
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
                  <Text className={`text-[15px] font-semibold ${'text-fog'}`} numberOfLines={1}>
                    {track.title}
                  </Text>
                  <Text className="text-[13px] text-muted" numberOfLines={1}>
                    {track.artist}
                  </Text>
                </View>
                <Text className="font-mono text-[12px] text-muted">{formatTime(track.durationMs)}</Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      <View className="rounded-2xl bg-panel border border-line p-5">
        <Text className="font-mono text-[12px] font-bold text-accent">SAVED PLAYLISTS</Text>
        <View className="h-16 items-center justify-center">
          <Text className="text-muted">No saved playlists, create one to get started</Text>
        </View>
      </View>
      <Pressable
        className="items-center rounded-2xl bg-ink border border-line p-5"
      >
        <Text className="text-[14px] text-fog font-semibold">+ Create Playlist</Text>
      </Pressable>
    </ScrollView>
  );
}
