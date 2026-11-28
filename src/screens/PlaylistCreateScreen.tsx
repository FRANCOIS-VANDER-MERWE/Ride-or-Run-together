/**
 * PLAYLIST CREATE — name a new playlist, then open its detail.
 * Rendered inside MusicScreen's ScrollView, so this returns a fragment
 * of Views, not its own ScrollView.
 */
import React, { useRef, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import type { TextInputInstance } from 'react-native';
import { ChevronLeft } from 'lucide-react-native';

interface PlaylistCreateScreenProps {
  onBack: () => void;
  onCreate: (name: string) => Promise<void>;
}

export default function PlaylistCreateScreen({
  onBack,
  onCreate,
}: PlaylistCreateScreenProps) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<TextInputInstance>(null);
  const trimmed = name.trim();

  const handleCreate = async () => {
    if (!trimmed || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onCreate(trimmed);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not create this playlist.'
      );
      setBusy(false);
    }
  };

  return (
    <>
      <Pressable onPress={onBack} className="flex-row items-center">
        <ChevronLeft size={18} color="#8A93A6" />
        <Text className="text-[15px] font-semibold text-muted">My Playlists</Text>
      </Pressable>
      <View className="rounded-2xl bg-panel border border-line p-5">
        <Text className="font-mono text-[12px] font-bold text-accent">
          NEW PLAYLIST
        </Text>
        <TextInput
          ref={inputRef}
          className="mt-3 rounded-xl border border-line bg-ink px-3 py-3 text-[16px] text-fog"
          placeholder="Playlist name"
          placeholderTextColor="#8A93A6"
          value={name}
          onChangeText={setName}
          onSubmitEditing={() => void handleCreate()}
          returnKeyType="done"
          autoCapitalize="words"
          autoCorrect={false}
          autoFocus
        />
        {error ? (
          <Text className="mt-2 text-[13px] leading-5 text-danger">{error}</Text>
        ) : null}
        <Pressable
          onPress={() => void handleCreate()}
          disabled={!trimmed || busy}
          className={`mt-4 items-center rounded-xl py-3 ${
            trimmed && !busy ? 'bg-volt' : 'bg-panel2'
          }`}
        >
          <Text
            className="text-[15px] font-bold"
            style={{ color: trimmed && !busy ? '#0A0C10' : '#8A93A6' }}
          >
            Create Playlist
          </Text>
        </Pressable>
      </View>
    </>
  );
}
