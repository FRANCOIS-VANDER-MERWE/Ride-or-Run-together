/**
 * CREW — step 1 placeholder for the 4-tab shell.
 * Session invites, friend requests, friends, and username search
 * live here. (Extracted from PackDeck in a later step.)
 */
import React from 'react';
import { Text, View } from 'react-native';

export default function CrewScreen() {
  return (
    <View className="flex-1 bg-ink px-5 py-6">
      <Text className="font-mono text-[11px] tracking-[2px] text-muted">CREW</Text>
      <Text className="mt-2 text-[28px] font-bold text-fog">Crew</Text>
      <Text className="mt-1 text-[15px] text-muted">
        Session invites, friend requests, friends, and username search live here.
      </Text>
      <Text className="mt-6 text-[12px] text-muted">
        Placeholder — the real CREW screen lands in a later step.
      </Text>
    </View>
  );
}
