/**
 * ADD SONGS — search the catalog and add tracks to a playlist.
 * A full view in the Music tab (not a modal): the same search field as
 * the Music tab, a RESULTS header, and a + on the far right of each
 * row. Tapping + adds the song (the button becomes a green checkmark);
 * tapping a row plays a 30s preview first. The back link returns to
 * the playlist, which refetches and shows the new songs.
 * Rendered inside MusicScreen's ScrollView, so this returns a fragment
 * of Views, not its own ScrollView.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Image, Pressable, Text, TextInput, View } from 'react-native';
import type { TextInputInstance } from 'react-native';
import { Check, ChevronLeft, Plus, Search, X } from 'lucide-react-native';

import { appleMusicProvider } from '../music/providers/AppleMusicProvider';
import { ProviderError } from '../music/types';
import type { CanonicalTrack } from '../music/types';
import type { PlaylistRow } from '../services/database.types';
import {
  addTrackToPlaylist,
  fetchPlaylistTracks,
  trackRowToCanonical,
} from '../services/musicDataService';

/** Identity for dedup and row keys. Must match trackKey in MusicScreen. */
const trackKey = (track: CanonicalTrack) =>
  track.providerIds.apple ?? track.isrc ?? track.title;

interface AddSongsScreenProps {
  playlist: PlaylistRow;
  onBack: () => void;
  onPreview: (track: CanonicalTrack) => void;
}

export default function AddSongsScreen({
  playlist,
  onBack,
  onPreview,
}: AddSongsScreenProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<CanonicalTrack[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [addedKeys, setAddedKeys] = useState<Set<string>>(new Set());
  const [addingKey, setAddingKey] = useState<string | null>(null);
  const inputRef = useRef<TextInputInstance>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // The songs already in the playlist, so their rows show a checkmark
  // instead of a + and cannot be added twice.
  useEffect(() => {
    let live = true;
    fetchPlaylistTracks(playlist.playlist_id)
      .then((rows) => {
        if (!live) return;
        setAddedKeys(
          new Set(rows.map((row) => trackKey(trackRowToCanonical(row))))
        );
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [playlist.playlist_id]);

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
      if (!mountedRef.current) return;
      setResults(found);
      if (found.length === 0) {
        setError('No songs found for that search.');
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setResults([]);
      setError(
        err instanceof ProviderError || err instanceof Error
          ? err.message
          : 'Search failed.'
      );
    } finally {
      if (mountedRef.current) setSearching(false);
    }
  };

  const handleAdd = async (track: CanonicalTrack) => {
    const key = trackKey(track);
    if (addedKeys.has(key) || addingKey === key) return;
    setAddingKey(key);
    try {
      await addTrackToPlaylist(playlist.playlist_id, {
        provider: 'apple_music',
        providerTrackId: track.providerIds.apple ?? track.isrc ?? track.title,
        title: track.title,
        artist: track.artist,
        album: track.album,
        durationMs: track.durationMs,
        artworkUrl: track.artworkUrl,
      });
      if (!mountedRef.current) return;
      setAddedKeys((prev) => new Set(prev).add(key));
    } catch (err) {
      if (mountedRef.current) {
        setError(
          err instanceof Error ? err.message : 'Could not add that song.'
        );
      }
    } finally {
      if (mountedRef.current) setAddingKey(null);
    }
  };

  return (
    <>
      <Pressable onPress={onBack} className="flex-row items-center">
        <ChevronLeft size={18} color="#8A93A6" />
        <Text className="text-[15px] font-semibold text-muted">
          {playlist.name}
        </Text>
      </Pressable>
      <View className="flex-row items-center gap-2 rounded-2xl border border-line bg-panel2 px-3 py-2.5">
        <Search size={18} color="#8A93A6" />
        <TextInput
          ref={inputRef}
          className="min-w-0 flex-1 text-[14px] text-fog"
          placeholder="Search Apple Music (song or artist)..."
          value={query}
          onChangeText={handleChangeQuery}
          onSubmitEditing={() => void handleSearch()}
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
      {searching ? (
        <Text className="text-[13px] text-muted">Searching…</Text>
      ) : null}
      {error ? (
        <Text className="text-[13px] leading-5 text-danger">{error}</Text>
      ) : null}
      {results.length > 0 ? (
        <View className="rounded-2xl bg-panel border border-line p-2">
          <Text className="px-3 pb-1 pt-2 font-mono text-[12px] font-bold text-accent">
            RESULTS
          </Text>
          {results.map((track, index) => {
            const key = trackKey(track);
            const added = addedKeys.has(key);
            const adding = addingKey === key;
            return (
              <Pressable
                key={`${key}-${index}`}
                onPress={() => onPreview(track)}
                className="flex-row items-center gap-3 rounded-xl px-3 py-2.5"
              >
                {track.artworkUrl ? (
                  <Image
                    source={{ uri: track.artworkUrl }}
                    className="h-12 w-12 rounded-lg"
                  />
                ) : (
                  <View className="h-12 w-12 items-center justify-center rounded-lg bg-panel2">
                    <Text className="text-[18px] text-muted">♪</Text>
                  </View>
                )}
                <View className="flex-1">
                  <Text
                    className={`text-[15px] font-semibold ${
                      added ? 'text-muted' : 'text-fog'
                    }`}
                    numberOfLines={1}
                  >
                    {track.title}
                  </Text>
                  <Text className="text-[13px] text-muted" numberOfLines={1}>
                    {track.artist}
                  </Text>
                </View>
                <Pressable
                  onPress={() => void handleAdd(track)}
                  disabled={added || adding}
                  className="p-2"
                  accessibilityRole="button"
                  accessibilityLabel={
                    added ? 'Already in playlist' : 'Add to playlist'
                  }
                >
                  {added ? (
                    <Check size={22} color="#34D399" />
                  ) : (
                    <Plus size={22} color="#E8ECF1" />
                  )}
                </Pressable>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </>
  );
}
