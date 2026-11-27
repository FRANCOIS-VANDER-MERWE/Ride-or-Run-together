/**
 * Compact account control for the app header: shows the signed-in
 * username. Tapping it opens the Profile overlay; sign-out lives
 * there. Renders nothing when Supabase is not configured or there
 * is no session.
 *
 * Sign-out used to be an Alert.alert confirm here, but
 * react-native-web implements Alert.alert() as an empty no-op, so
 * the button was dead on web. The confirm is now a custom modal on
 * the Profile screen, which works identically on web and native.
 */
import React from 'react';
import { Pressable, Text } from 'react-native';
import { useAuth } from './AuthProvider';

export default function AccountButton({ onOpenProfile }: { onOpenProfile: () => void }) {
  const auth = useAuth();
  if (!auth.configured || !auth.session) return null;
  const label = auth.profile?.username ?? auth.user?.email ?? 'Account';

  return (
    <Pressable onPress={onOpenProfile} className="max-w-[140px] rounded-full border border-line px-2.5 py-[5px]">
      <Text className="text-[12px] font-bold text-[#D4FF00]" numberOfLines={1}>
        @{label.replace(/^@/, '')}
      </Text>
    </Pressable>
  );
}
