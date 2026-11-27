/**
 * Decides what the user sees based on auth state:
 * - Supabase not configured: the app, unauthenticated (dev and demo).
 * - Restoring a session: a short splash.
 * - No session: the sign-in screen.
 * - Session, music onboarding not seen: the Apple Music connect screen.
 * - Session: the app.
 */
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { useAuth } from './AuthProvider';
import AuthScreen from './AuthScreen';
import MusicConnectScreen from './MusicConnectScreen';
import { hasSeenMusicOnboarding } from '../music/storage';

export default function AuthGate({ children }: { children: React.ReactNode }) {
  const auth = useAuth();
  // null = onboarding flag not read yet; true = show the connect screen once.
  const [showMusicConnect, setShowMusicConnect] = useState<boolean | null>(null);

  useEffect(() => {
    if (!auth.session) {
      setShowMusicConnect(null);
      return;
    }
    let live = true;
    hasSeenMusicOnboarding()
      .then((seen) => {
        if (live) setShowMusicConnect(!seen);
      })
      .catch(() => {
        // If the flag cannot be read, do not block the app on it.
        if (live) setShowMusicConnect(false);
      });
    return () => {
      live = false;
    };
  }, [auth.session]);

  if (!auth.configured) return <>{children}</>;

  if (auth.loading) {
    return (
      <View className="flex-1 items-center justify-center gap-4 bg-ink">
        <Text className="text-[22px] font-extrabold tracking-[2px] text-fog">PACELOCK</Text>
        <ActivityIndicator color="#D4FF00" />
      </View>
    );
  }

  if (!auth.session) return <AuthScreen />;

  if (showMusicConnect === null) {
    return (
      <View className="flex-1 items-center justify-center gap-4 bg-ink">
        <Text className="text-[22px] font-extrabold tracking-[2px] text-fog">PACELOCK</Text>
        <ActivityIndicator color="#D4FF00" />
      </View>
    );
  }

  if (showMusicConnect) {
    return <MusicConnectScreen onDone={() => setShowMusicConnect(false)} />;
  }

  return <>{children}</>;
}
