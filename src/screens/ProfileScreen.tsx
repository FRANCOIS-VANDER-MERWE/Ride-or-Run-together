/**
 * Profile overlay — opened from the @username pill in the header
 * or the MUSIC tab's Apple Music button (which opens it with the
 * music connect modal already open).
 * Full-screen over the tab shell; back returns to the tab you were on.
 *
 * Sign Out and the music account connection are wired up. Everything
 * else on this screen is placeholder content from the mockup, to be
 * wired in later steps: stats. The username itself is real (same source as the header pill).
 */
import React, { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, Switch, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ChevronLeft } from 'lucide-react-native';
import { useAuth } from '../auth/AuthProvider';
import { appleMusicProvider } from '../music/providers/AppleMusicProvider';
import { setMusicOnboardingSeen } from '../music/storage';
import type { AuthState } from '../music/types';
import {updateProfile, UsernameTakenError} from '../services/profilesService';

export default function ProfileScreen({
  onClose,
  musicModalOpen,
  onCloseMusicModal,
}: {
  onClose: () => void;
  musicModalOpen: boolean;
  onCloseMusicModal: () => void;
}) {
  const auth = useAuth();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const label = auth.profile?.username ?? auth.user?.email ?? 'Account';

  const handleSignOut = () => {
    setConfirmOpen(false);
    void auth.signOut();
  };

  // --- Username editing. The modal opens pre-filled with the current
  // username; Save is where the update logic goes.
  const [usernameModalOpen, setUsernameModalOpen] = useState(false);
  const [usernameDraft, setUsernameDraft] = useState('');
  const [usernameError, setUsernameError] = useState<string | null>(null);

  const openUsernameModal = () => {
    setUsernameDraft(auth.profile?.username ?? '');
    setUsernameError(null);
    setUsernameModalOpen(true);
  };

  const closeUsernameModal = () => {
    setUsernameModalOpen(false);
  };



  const shareLive = auth.profile?.share_live_location ?? false;
  const [savingShare, setSavingShare] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);

  const toggleShareLive = async () => {
    if (savingShare || !auth.user) return;
    setSavingShare(true);
    setShareError(null);
    
    try {
      await updateProfile(auth.user.id, { share_live_location: !shareLive});
      await auth.refreshProfile();
    } catch {
      setShareError('Could not change location sharing. Please try again.');
    } finally {
      setSavingShare(false);
    }
  } 


  const validateUsername = (username: string) => /^[A-Za-z0-9_]{3,15}$/.test(username);

  const [savingUsername, setSavingUsername] = useState(false);

const handleSaveUsername = async () => {
  if(savingUsername) return;
  const newUsername = usernameDraft.trim();
  
  if(newUsername === '') {
    setUsernameError('Username cannot be empty.');
    return; 
  }

  if(!validateUsername(newUsername)) {
    setUsernameError('Username must be 3-15 characters long and can only contain letters, numbers, and underscores.');
    return;
  }
  if(newUsername === auth.profile?.username) {
    closeUsernameModal();
    return;
  }

  setSavingUsername(true);
  setUsernameError(null);

  try {
    await updateProfile(auth.user!.id, { username: newUsername });
    await auth.refreshProfile();
    closeUsernameModal();
  } catch (err) {
    setUsernameError(err instanceof UsernameTakenError ? err.message : 'Did not save username. Please try again.');
  } finally {
    setSavingUsername(false);
  }
}



  // --- Apple Music connection. The provider singleton is the source of
  // truth; this screen reads it fresh on every mount (Profile mounts
  // anew each time it opens) and refreshes it after a connect/disconnect.
  const [appleAuth, setAppleAuth] = useState<AuthState | null>(null);
  // The modal starts closed and opens in an effect after mount. Starting
  // visible blanked the screen when Profile was opened from the MUSIC
  // tab, so it is always opened after the first paint instead. Profile
  // mounts fresh on every open, so this only fires once per open.
  const [connectModalOpen, setConnectModalOpen] = useState(false);
  const [musicBusy, setMusicBusy] = useState(false);
  const [musicError, setMusicError] = useState<string | null>(null);
  const connected = !!appleAuth?.isConnected;

  useEffect(() => {
    appleMusicProvider.getAuthState().then(setAppleAuth).catch(() => {});
  }, []);

  useEffect(() => {
    if (musicModalOpen) setConnectModalOpen(true);
  }, [musicModalOpen]);

  const closeConnectModal = () => {
    setConnectModalOpen(false);
    onCloseMusicModal();
  };

  const handleConfirmMusic = async () => {
    closeConnectModal();
    setMusicBusy(true);
    setMusicError(null);
    try {
      if (connected) {
        await appleMusicProvider.disconnect();
      } else {
        await appleMusicProvider.connect();
        await setMusicOnboardingSeen();
      }
      setAppleAuth(await appleMusicProvider.getAuthState());
    } catch (err) {
      setMusicError(
        err instanceof Error ? err.message : 'Could not change the music connection.'
      );
    } finally {
      setMusicBusy(false);
    }
  };

  // The screen renders as an absolutely positioned overlay in App.tsx
  // (inset-0), which escapes the shell SafeAreaView's padding — absolute
  // children anchor to the padding box, so without its own safe area
  // this top bar would sit under the status bar / notch. The bottom
  // edge matters too: the overlay hides the tab bar, so the home
  // indicator is the only thing below the Sign Out button.
  return (
    <SafeAreaView className="flex-1 bg-ink" edges={['top', 'bottom']}>
      {/* Top bar — back returns to the tab underneath. */}
      <View className="flex-row items-center gap-2 border-b border-line px-5 py-3.5">
        <Pressable onPress={onClose} className="p-1" accessibilityLabel="Back">
          <ChevronLeft size={26} color="#E8EAF0" />
        </Pressable>
        <Text className="text-[17px] font-bold text-fog">Back</Text>
      </View>

      <ScrollView className="flex-1 px-5 py-4" contentContainerStyle={{ paddingBottom: 24 }}>
        {/* PROFILE — placeholder except the username, which is real. */}
        <View className="rounded-2xl border border-line bg-panel p-5">
          <Text className="font-mono text-[11px] tracking-[2px] text-accent">PROFILE</Text>
          <View className="mt-3 flex-row items-center justify-between">
            <Text className="text-[24px] font-bold text-fog">@{label.replace(/^@/, '')}</Text>
            {/* Opens the change-username modal below. */}
            <Pressable
              onPress={openUsernameModal}
              className="rounded-full border border-line px-3 py-1.5"
              accessibilityRole="button"
              accessibilityLabel="Change username"
            >
              <Text className="text-[13px] text-fog">✎ username</Text>
            </Pressable>
          </View>
          <View className="mt-4 flex-row items-center justify-between">
            <Text className="text-[15px] font-semibold text-fog">Share live location</Text>
            <Switch 
              value={shareLive}
              onValueChange={toggleShareLive}
              disabled={savingShare}
              thumbColor={shareLive ? '#00FF00' : '#FFFFFF'}
              trackColor={{ false: '#767577', true: '#81b0ff' }}
              accessibilityLabel = "Share live location"
            />
          </View>
          {shareError ? <Text className="mt-2 text-[13px] text-danger">{shareError}</Text> : null}
          {/* Placeholder: wire Member since to profiles.created_at later. */}
          <Text className="mt-3 text-[13px] text-muted">Member since Nov 2026 · Last active just now</Text>
        </View>

        {/* MY STATS — placeholder values from the mockup. */}
        <View className="mt-4 rounded-2xl border border-line bg-panel p-5">
          <Text className="font-mono text-[11px] tracking-[2px] text-accent">MY STATS</Text>
          <Text className="mt-3 text-[15px] font-semibold leading-6 text-fog">Rides 24 · Group rides 18</Text>
          <Text className="text-[15px] font-semibold leading-6 text-fog">Distance 412.6 km · Moving 21.4 h</Text>
          <Text className="text-[15px] font-semibold leading-6 text-fog">Elevation 3,240 m · Longest 42.0 km</Text>
          <Text className="text-[15px] font-semibold leading-6 text-fog">Streak 5 weeks</Text>
        </View>

        {/* MUSIC ACCOUNTS — live. The status line IS the button: tapping it
            opens the connect / disconnect modal. No separate button. */}
        <View className="mt-4 rounded-2xl border border-line bg-panel p-5">
          <Text className="font-mono text-[11px] tracking-[2px] text-muted">MUSIC ACCOUNTS</Text>
          <Pressable
            onPress={() => setConnectModalOpen(true)}
            disabled={musicBusy}
            className="mt-3 flex-row items-center justify-between"
            accessibilityRole="button"
            accessibilityLabel={connected ? 'Apple Music connected. Tap to disconnect.' : 'Apple Music disconnected. Tap to connect.'}
          >
            <Text className={`text-[15px] font-semibold ${connected ? 'text-accent' : 'text-danger'}`}>
              {connected ? '✓ Apple Music connected' : '✕ Apple Music disconnected'}
            </Text>
            <Text className="text-[18px] text-muted">›</Text>
          </Pressable>
          {musicError ? (
            <Text className="mt-2 text-[13px] leading-5 text-danger">{musicError}</Text>
          ) : null}
          <Text className="mt-2 text-[13px] text-muted">Tokens never shown — encrypted server-side.</Text>
        </View>

        {/* The one real action on this screen. */}
        <Pressable
          onPress={() => setConfirmOpen(true)}
          className="mt-4 items-center rounded-xl border border-line bg-panel2 py-3.5"
        >
          <Text className="text-[16px] font-bold text-danger">Sign Out</Text>
        </Pressable>
      </ScrollView>

      {/* Sign-out confirm — custom modal so it works identically on web and native. */}
      <Modal transparent visible={confirmOpen} animationType="fade" onRequestClose={() => setConfirmOpen(false)}>
        <View className="flex-1 items-center justify-center">
          <Pressable
            className="absolute inset-0"
            style={{ backgroundColor: 'rgba(4,6,8,0.65)' }}
            onPress={() => setConfirmOpen(false)}
          />
          <View className="w-[420px] max-w-[90%] rounded-2xl border border-line bg-panel p-6">
            <View className="flex-row items-center justify-between">
              <Text className="text-[20px] font-bold text-fog">Sign out</Text>
              <Pressable onPress={() => setConfirmOpen(false)} className="p-1">
                <Text className="text-[22px] leading-none text-muted">×</Text>
              </Pressable>
            </View>
            <Text className="mt-3 text-[16px] leading-6 text-muted">
              Signed in as <Text className="font-semibold text-fog">@{label.replace(/^@/, '')}</Text>. Sign out of PACELOCK?
            </Text>
            <View className="mt-6 flex-row gap-3">
              <Pressable
                onPress={() => setConfirmOpen(false)}
                className="flex-1 items-center rounded-xl border border-line bg-panel2 py-3.5"
              >
                <Text className="text-[16px] font-semibold text-fog">Cancel</Text>
              </Pressable>
              <Pressable onPress={handleSignOut} className="flex-1 items-center rounded-xl bg-danger py-3.5">
                <Text className="text-[16px] font-bold text-ink">Sign Out</Text>
              </Pressable>
            </View>
            <Text className="mt-4 text-center text-[13px] leading-5 text-muted">
              Your music connection stays on — signing back in won’t ask you to connect again.
            </Text>
          </View>
        </View>
      </Modal>

      {/* Change username — same custom-modal pattern as sign-out. Opened
          from the ✎ username pill in the PROFILE card. */}
      <Modal transparent visible={usernameModalOpen} animationType="fade" onRequestClose={closeUsernameModal}>
        <View className="flex-1 items-center justify-center">
          <Pressable
            className="absolute inset-0"
            style={{ backgroundColor: 'rgba(4,6,8,0.65)' }}
            onPress={closeUsernameModal}
          />
          <View className="w-[420px] max-w-[90%] rounded-2xl border border-line bg-panel p-6">
            <View className="flex-row items-center justify-between">
              <Text className="text-[20px] font-bold text-fog">Change username</Text>
              <Pressable onPress={closeUsernameModal} className="p-1">
                <Text className="text-[22px] leading-none text-muted">×</Text>
              </Pressable>
            </View>
            <TextInput
              className="mt-4 rounded-xl border border-line bg-panel2 px-4 py-3 text-[16px] text-fog"
              value={usernameDraft}
              onChangeText={setUsernameDraft}
              onSubmitEditing={handleSaveUsername}
              placeholder="New username"
              placeholderTextColor="#8A93A6"
              autoCapitalize="none"
              autoCorrect={false}
              autoFocus
              returnKeyType="done"
              accessibilityLabel="New username"
            />
            {usernameError ? (
              <Text className="mt-2 text-[13px] leading-5 text-danger">{usernameError}</Text>
            ) : null}
            <View className="mt-6 flex-row gap-3">
              <Pressable
                onPress={closeUsernameModal}
                className="flex-1 items-center rounded-xl border border-line bg-panel2 py-3.5"
              >
                <Text className="text-[16px] font-semibold text-fog">Cancel</Text>
              </Pressable>
              <Pressable onPress={handleSaveUsername} className="flex-1 items-center rounded-xl bg-volt py-3.5">
                <Text className="text-[16px] font-bold text-ink">Save</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Apple Music connect / disconnect — same custom-modal pattern as
          sign-out. Opened from the MUSIC ACCOUNTS status line, or from
          the MUSIC tab, which opens Profile with this modal already open. */}
      <Modal transparent visible={connectModalOpen} animationType="fade" onRequestClose={closeConnectModal}>
        <View className="flex-1 items-center justify-center">
          <Pressable
            className="absolute inset-0"
            style={{ backgroundColor: 'rgba(4,6,8,0.65)' }}
            onPress={closeConnectModal}
          />
          <View className="w-[420px] max-w-[90%] rounded-2xl border border-line bg-panel p-6">
            <View className="flex-row items-center justify-between">
              <Text className="text-[20px] font-bold text-fog">
                {connected ? 'Disconnect from Apple Music?' : 'Connect to Apple Music?'}
              </Text>
              <Pressable onPress={closeConnectModal} className="p-1">
                <Text className="text-[22px] leading-none text-muted">×</Text>
              </Pressable>
            </View>
            <View className="mt-6 flex-row gap-3">
              <Pressable
                onPress={closeConnectModal}
                className="flex-1 items-center rounded-xl border border-line bg-panel2 py-3.5"
              >
                <Text className="text-[16px] font-semibold text-fog">No</Text>
              </Pressable>
              <Pressable
                onPress={handleConfirmMusic}
                className={`flex-1 items-center rounded-xl py-3.5 ${connected ? 'bg-danger' : 'bg-volt'}`}
              >
                <Text className="text-[16px] font-bold text-ink">Yes</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

