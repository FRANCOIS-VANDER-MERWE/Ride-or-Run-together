/**
 * Profile overlay — opened from the @username pill in the header.
 * Full-screen over the tab shell; back returns to the tab you were on.
 *
 * Only Sign Out is wired up for now. Everything else on this screen
 * is placeholder content from the mockup, to be wired in later steps:
 * username editing, the live-location toggle, stats, and music accounts.
 * The username itself is real (same source as the header pill).
 */
import React, { useState } from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { ChevronLeft } from 'lucide-react-native';
import { useAuth } from '../auth/AuthProvider';

export default function ProfileScreen({ onClose }: { onClose: () => void }) {
  const auth = useAuth();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const label = auth.profile?.username ?? auth.user?.email ?? 'Account';

  const handleSignOut = () => {
    setConfirmOpen(false);
    void auth.signOut();
  };

  return (
    <View className="flex-1 bg-ink">
      {/* Top bar — back returns to the tab underneath. */}
      <View className="flex-row items-center gap-2 border-b border-line px-5 py-3.5">
        <Pressable onPress={onClose} className="p-1" accessibilityLabel="Back">
          <ChevronLeft size={26} color="#E8EAF0" />
        </Pressable>
        <Text className="text-[17px] font-bold text-fog">Profile</Text>
      </View>

      <ScrollView className="flex-1 px-5 py-4" contentContainerStyle={{ paddingBottom: 24 }}>
        {/* PROFILE — placeholder except the username, which is real. */}
        <View className="rounded-2xl border border-line bg-panel p-5">
          <Text className="font-mono text-[11px] tracking-[2px] text-accent">PROFILE</Text>
          <View className="mt-3 flex-row items-center justify-between">
            <Text className="text-[24px] font-bold text-fog">@{label.replace(/^@/, '')}</Text>
            {/* Placeholder: username editing comes in a later step. */}
            <View className="rounded-full border border-line px-3 py-1.5">
              <Text className="text-[13px] text-fog">✎ username</Text>
            </View>
          </View>
          <View className="mt-4 flex-row items-center justify-between">
            <Text className="text-[15px] font-semibold text-fog">Share live location</Text>
            {/* Placeholder: wire to profiles.share_live_location later. */}
            <Text className="text-[18px] font-bold text-accent">ON</Text>
          </View>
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

        {/* MUSIC ACCOUNTS — placeholder; wire to the real music account state later. */}
        <View className="mt-4 rounded-2xl border border-line bg-panel p-5">
          <Text className="font-mono text-[11px] tracking-[2px] text-muted">MUSIC ACCOUNTS</Text>
          <Text className="mt-3 text-[15px] font-semibold text-fog">apple_music · linked</Text>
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
    </View>
  );
}
