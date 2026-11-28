/**
 * PLAYLIST DETAIL — one saved playlist, opened from the Music tab.
 * Title only, no header artwork. Play / Queue All / Play Next act on
 * the whole playlist against the local solo queue (MusicScreen owns
 * the queue): Play starts from the top and queues the rest, Queue All
 * appends every track, Play Next inserts them after the song playing
 * now. Nothing already queued or playing is ever added twice, and the
 * existing queue is never cleared.
 * Track rows: tap to play now; the 3-dot menu offers Play Next, Add to
 * Queue, Delete from Playlist. + Add Songs opens the Add Songs view.
 * The title edits inline (pencil -> text field with save / cancel).
 * Rendered inside MusicScreen's ScrollView, so this returns a fragment
 * of Views, not its own ScrollView.
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  Image,
  Modal,
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { TextInputInstance } from 'react-native';
import { Check, ChevronLeft, MoreVertical, X } from 'lucide-react-native';

import type { CanonicalTrack } from '../music/types';
import type { PlaylistRow } from '../services/database.types';
import {
  deletePlaylist,
  fetchPlaylistTracks,
  removeTrackFromPlaylist,
  renamePlaylist,
  trackRowToCanonical,
} from '../services/musicDataService';

function formatTime(ms: number | null | undefined): string {
  if (!ms || ms < 0) return '0:00';
  const s = Math.floor(ms / 1000);
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${rem < 10 ? '0' : ''}${rem}`;
}

interface PlaylistTrackItem {
  track: CanonicalTrack;
  trackId: string;
}

interface PlaylistDetailScreenProps {
  playlist: PlaylistRow;
  onBack: () => void;
  onAddSongs: () => void;
  onPlayTrack: (track: CanonicalTrack) => void;
  onPlayAll: (tracks: CanonicalTrack[]) => void;
  onPlayNextAll: (tracks: CanonicalTrack[]) => void;
  onQueueAll: (tracks: CanonicalTrack[]) => void;
  onPlayNext: (track: CanonicalTrack) => void;
  onEnqueue: (track: CanonicalTrack) => void;
  onRename: (name: string) => void;
  onDeletePlaylist: () => void;
}

export default function PlaylistDetailScreen({
  playlist,
  onBack,
  onAddSongs,
  onPlayTrack,
  onPlayAll,
  onPlayNextAll,
  onQueueAll,
  onPlayNext,
  onEnqueue,
  onRename,
  onDeletePlaylist,
}: PlaylistDetailScreenProps) {
  const [items, setItems] = useState<PlaylistTrackItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [menuItem, setMenuItem] = useState<PlaylistTrackItem | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draftName, setDraftName] = useState(playlist.name);
  const [busy, setBusy] = useState(false);
  const nameInputRef = useRef<TextInputInstance>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    fetchPlaylistTracks(playlist.playlist_id)
      .then((rows) => {
        if (!live) return;
        setItems(
          rows.map((row) => ({
            track: trackRowToCanonical(row),
            trackId: row.track_id,
          }))
        );
        setLoading(false);
      })
      .catch((err) => {
        if (!live) return;
        setError(
          err instanceof Error ? err.message : 'Could not load this playlist.'
        );
        setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [playlist.playlist_id]);

  const tracks = items.map((i) => i.track);
  const totalMs = tracks.reduce((sum, t) => sum + (t.durationMs ?? 0), 0);
  const meta = `${items.length} ${items.length === 1 ? 'song' : 'songs'} · ${formatTime(totalMs)}`;

  const handleSaveRename = async () => {
    const name = draftName.trim();
    if (!name || name === playlist.name) {
      setEditing(false);
      setDraftName(playlist.name);
      return;
    }
    setBusy(true);
    try {
      await renamePlaylist(playlist.playlist_id, name);
      if (!mountedRef.current) return;
      onRename(name);
      setEditing(false);
    } catch (err) {
      if (mountedRef.current) {
        setError(
          err instanceof Error ? err.message : 'Could not rename this playlist.'
        );
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const handleCancelRename = () => {
    setEditing(false);
    setDraftName(playlist.name);
  };

  const handleDeleteTrack = async (item: PlaylistTrackItem) => {
    setMenuItem(null);
    setBusy(true);
    try {
      await removeTrackFromPlaylist(playlist.playlist_id, item.trackId);
      if (!mountedRef.current) return;
      setItems((prev) => prev.filter((i) => i.trackId !== item.trackId));
    } catch (err) {
      if (mountedRef.current) {
        setError(
          err instanceof Error ? err.message : 'Could not remove that song.'
        );
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const handleDeletePlaylist = async () => {
    setDeleteConfirm(false);
    setBusy(true);
    try {
      await deletePlaylist(playlist.playlist_id);
      onDeletePlaylist();
    } catch (err) {
      if (mountedRef.current) {
        setError(
          err instanceof Error ? err.message : 'Could not delete this playlist.'
        );
        setBusy(false);
      }
    }
  };

  return (
    <>
      <Pressable onPress={onBack} className="flex-row items-center">
        <ChevronLeft size={18} color="#8A93A6" />
        <Text className="text-[15px] font-semibold text-muted">My Playlists</Text>
      </Pressable>
      <View className="rounded-2xl bg-panel border border-line p-5">
        {editing ? (
          <View className="flex-row items-center gap-2">
            <TextInput
              ref={nameInputRef}
              className="min-w-0 flex-1 rounded-xl border border-accent bg-ink px-3 py-2 text-[20px] font-bold text-fog"
              value={draftName}
              onChangeText={setDraftName}
              onSubmitEditing={() => void handleSaveRename()}
              returnKeyType="done"
              autoCapitalize="words"
              autoCorrect={false}
              autoFocus
            />
            <Pressable
              onPress={() => void handleSaveRename()}
              disabled={busy}
              className="h-10 w-10 items-center justify-center rounded-full bg-accent"
              accessibilityLabel="Save name"
            >
              <Check size={20} color="#0A0C10" />
            </Pressable>
            <Pressable
              onPress={handleCancelRename}
              disabled={busy}
              className="h-10 w-10 items-center justify-center"
              accessibilityLabel="Cancel rename"
            >
              <X size={20} color="#8A93A6" />
            </Pressable>
          </View>
        ) : (
          <View className="flex-row items-center gap-2">
            <Text className="flex-1 text-[22px] font-bold text-fog" numberOfLines={1}>
              {playlist.name}
            </Text>
            <Pressable
              onPress={() => {
                setDraftName(playlist.name);
                setEditing(true);
              }}
              className="p-2"
              accessibilityLabel="Rename playlist"
            >
              <Text className="text-[18px] text-muted">✎</Text>
            </Pressable>
          </View>
        )}
        <Text className="mt-1 text-[13px] text-muted">{meta}</Text>
        <View className="mt-4 flex-row gap-2">
          <Pressable
            onPress={() => onPlayAll(tracks)}
            disabled={tracks.length === 0 || busy}
            className="flex-1 items-center rounded-xl bg-volt py-3"
            accessibilityLabel="Play playlist"
          >
            <Text className="text-[15px] font-bold" style={{ color: '#0A0C10' }}>
              ▶ Play
            </Text>
          </Pressable>
          <Pressable
            onPress={() => onQueueAll(tracks)}
            disabled={tracks.length === 0 || busy}
            className="flex-1 items-center rounded-xl border border-line py-3"
            accessibilityLabel="Queue all"
          >
            <Text className="text-[15px] font-semibold text-fog">Queue All</Text>
          </Pressable>
          <Pressable
            onPress={() => onPlayNextAll(tracks)}
            disabled={tracks.length === 0 || busy}
            className="flex-1 items-center rounded-xl border border-line py-3"
            accessibilityLabel="Play next"
          >
            <Text className="text-[15px] font-semibold text-fog">Play Next</Text>
          </Pressable>
        </View>
      </View>
      {error ? (
        <Text className="text-[13px] leading-5 text-danger">{error}</Text>
      ) : null}
      <View className="rounded-2xl bg-panel border border-line p-2">
        <Text className="px-3 pb-1 pt-2 font-mono text-[12px] font-bold text-accent">
          TRACKS
        </Text>
        {loading ? (
          <View className="items-center justify-center py-6">
            <Text className="text-muted">Loading songs…</Text>
          </View>
        ) : items.length === 0 ? (
          <View className="items-center justify-center px-3 py-6">
            <Text className="text-center text-muted">
              No songs yet — add some below.
            </Text>
          </View>
        ) : (
          items.map((item, index) => (
            <Pressable
              key={`${item.trackId}-${index}`}
              onPress={() => onPlayTrack(item.track)}
              disabled={busy}
              className="flex-row items-center gap-3 rounded-xl px-3 py-2.5"
            >
              {item.track.artworkUrl ? (
                <Image
                  source={{ uri: item.track.artworkUrl }}
                  className="h-12 w-12 rounded-lg"
                />
              ) : (
                <View className="h-12 w-12 items-center justify-center rounded-lg bg-panel2">
                  <Text className="text-[18px] text-muted">♪</Text>
                </View>
              )}
              <View className="flex-1">
                <Text
                  className="text-[15px] font-semibold text-fog"
                  numberOfLines={1}
                >
                  {item.track.title}
                </Text>
                <Text className="text-[13px] text-muted" numberOfLines={1}>
                  {item.track.artist}
                </Text>
              </View>
              <Pressable
                onPress={() => setMenuItem(item)}
                disabled={busy}
                className="p-2"
                accessibilityLabel="Song options"
              >
                <MoreVertical size={20} color="#8A93A6" />
              </Pressable>
            </Pressable>
          ))
        )}
        <Pressable
          onPress={onAddSongs}
          disabled={busy}
          className="mx-3 mb-2 mt-2 items-center rounded-xl border border-dashed border-line py-3"
        >
          <Text className="text-[15px] font-semibold text-muted">+ Add Songs</Text>
        </Pressable>
      </View>
      <Pressable
        onPress={() => setDeleteConfirm(true)}
        disabled={busy}
        className="items-center py-2"
      >
        <Text className="text-[15px] font-semibold text-danger">
          Delete Playlist
        </Text>
      </Pressable>
      <Modal
        visible={menuItem !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setMenuItem(null)}
      >
        <Pressable
          className="flex-1"
          style={{ backgroundColor: 'rgba(4,6,8,0.65)' }}
          onPress={() => setMenuItem(null)}
        >
          <View className="mt-auto rounded-t-3xl bg-panel2 px-6 pb-8 pt-3">
            <View className="mb-3 h-1.5 w-14 self-center rounded-full bg-line" />
            <Text
              className="text-center text-[17px] font-bold text-fog"
              numberOfLines={1}
            >
              {menuItem?.track.title}
            </Text>
            <Text
              className="mb-2 text-center text-[14px] text-muted"
              numberOfLines={1}
            >
              {menuItem?.track.artist}
            </Text>
            <Pressable
              onPress={() => {
                if (menuItem) onPlayNext(menuItem.track);
                setMenuItem(null);
              }}
              className="border-b border-line py-4"
            >
              <Text className="text-[16px] font-semibold text-fog">Play Next</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                if (menuItem) onEnqueue(menuItem.track);
                setMenuItem(null);
              }}
              className="border-b border-line py-4"
            >
              <Text className="text-[16px] font-semibold text-fog">Add to Queue</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                if (menuItem) void handleDeleteTrack(menuItem);
              }}
              className="border-b border-line py-4"
            >
              <Text className="text-[16px] font-semibold text-danger">
                Delete from Playlist
              </Text>
            </Pressable>
            <Pressable onPress={() => setMenuItem(null)} className="py-4">
              <Text className="text-[16px] font-semibold text-muted">Cancel</Text>
            </Pressable>
          </View>
        </Pressable>
      </Modal>
      <Modal
        visible={deleteConfirm}
        transparent
        animationType="fade"
        onRequestClose={() => setDeleteConfirm(false)}
      >
        <Pressable
          className="flex-1 items-center justify-center px-6"
          style={{ backgroundColor: 'rgba(4,6,8,0.65)' }}
          onPress={() => setDeleteConfirm(false)}
        >
          <View className="w-[420px] max-w-[90%] rounded-2xl bg-panel2 p-5">
            <Text className="text-[18px] font-bold text-fog">
              Delete this playlist?
            </Text>
            <Text className="mt-2 text-[14px] leading-5 text-muted">
              “{playlist.name}” will be deleted. The songs stay in the
              catalog — only the playlist goes.
            </Text>
            <View className="mt-4 flex-row gap-2">
              <Pressable
                onPress={() => setDeleteConfirm(false)}
                className="flex-1 items-center rounded-xl border border-line py-3"
              >
                <Text className="text-[15px] font-semibold text-fog">Cancel</Text>
              </Pressable>
              <Pressable
                onPress={() => void handleDeletePlaylist()}
                disabled={busy}
                className="flex-1 items-center rounded-xl bg-danger py-3"
              >
                <Text
                  className="text-[15px] font-bold"
                  style={{ color: '#0A0C10' }}
                >
                  Delete
                </Text>
              </Pressable>
            </View>
          </View>
        </Pressable>
      </Modal>
    </>
  );
}
