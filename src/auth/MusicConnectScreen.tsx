/**
 * Optional Apple Music connect screen, shown once after sign-up
 * (and once on next launch for existing users who never saw it).
 * Styled to match AuthScreen: volt P mark, panel card, volt header,
 * volt primary button.
 *
 * Copy is honest per platform: on web with a developer token, Connect
 * runs real MusicKit authorization for full tracks; everywhere else it
 * just turns on catalog mode (30s previews, no account), which is what
 * lets this device hear the DJ's track when the pack plays.
 * Connect and Skip both record the onboarding flag and move on —
 * this screen never shows again.
 */
import React, { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { appleMusicProvider } from '../music/providers/AppleMusicProvider';
import { setMusicOnboardingSeen } from '../music/storage';

export default function MusicConnectScreen({ onDone }: { onDone: () => void }) {
  const fullSongs = appleMusicProvider.canUseMusicKit();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const finish = async () => {
    await setMusicOnboardingSeen().catch(() => {});
    onDone();
  };

  const handleConnect = async () => {
    setBusy(true);
    setError(null);
    try {
      await appleMusicProvider.connect();
      await finish();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Apple Music connect failed.');
      setBusy(false);
    }
  };

  const handleSkip = () => {
    void finish();
  };

  return (
    <SafeAreaView className="flex-1 bg-ink" edges={['top', 'bottom']}>
      <ScrollView contentContainerClassName="grow justify-center gap-6 p-6">
        <View className="items-center gap-1.5">
          <View className="mb-1.5 h-[52px] w-[52px] items-center justify-center rounded-[14px] bg-[#D4FF00]">
            <Text className="text-[26px] font-extrabold text-ink">P</Text>
          </View>
          <Text className="text-[26px] font-extrabold tracking-[2px] text-fog">PACELOCK</Text>
          <Text className="text-[13px] text-muted">Group Biking App</Text>
        </View>

        <View className="gap-2 rounded-2xl border border-line bg-panel p-5">
          <Text className="mb-2 text-[13px] font-bold tracking-[1.5px] text-[#D4FF00]">
            CONNECT TO APPLE MUSIC
          </Text>

          <Text className="text-[17px] font-semibold leading-[24px] text-fog">
            {fullSongs
              ? 'Connect Apple Music to hear full songs'
              : 'Turn on music to hear the pack'}
          </Text>
          <Text className="text-[14px] leading-[20px] text-muted">
            {fullSongs
              ? 'Real Apple ID authorization through MusicKit.'
              : 'Catalog mode, 30-second previews, no account involved.'}
          </Text>

          {error && <Text className="mt-2 text-[13px] text-danger">{error}</Text>}

          <View className="mt-4 flex-row gap-3">
            <Pressable
              className={`flex-1 items-center rounded-[10px] bg-[#D4FF00] py-[13px] ${busy ? 'opacity-60' : ''}`}
              disabled={busy}
              onPress={handleConnect}
            >
              {busy ? (
                <ActivityIndicator color="#080B10" />
              ) : (
                <Text className="text-[15px] font-extrabold text-ink">Connect</Text>
              )}
            </Pressable>
            <Pressable
              className="flex-1 items-center rounded-[10px] border border-line bg-panel2 py-[13px]"
              disabled={busy}
              onPress={handleSkip}
            >
              <Text className="text-[15px] font-semibold text-fog">Skip</Text>
            </Pressable>
          </View>
        </View>

        <Text className="text-center text-[13px] leading-[18px] text-muted">
          This screen only shows once. You can{' '}
          {fullSongs ? 'connect' : 'turn this on'} later from the Music tab.
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}
