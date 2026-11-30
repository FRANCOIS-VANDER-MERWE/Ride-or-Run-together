/**
 * PACELOCK shell. Four tabs, all backed by real data:
 * NOW (adaptive home: no session, invites, lobby, ride mode, recap),
 * PLAN (routes and the session wizard), CREW (invites, friends),
 * MUSIC (Apple Music player that publishes to the pack).
 * Profile opens as an overlay from the @username pill in the header
 * or the MUSIC tab's Apple Music button (which opens Profile with the
 * music connect modal already open). Auth wraps everything; without a
 * session the gate shows the sign-in screen. The old 3-tab components
 * (ComplicationsView, PackDeck, MusicSyncDeck) stay in the tree
 * unrendered until each tab's real screen lands.
 */
import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { Home, Music2, Route, Users } from 'lucide-react-native';
import { AuthProvider } from './auth/AuthProvider';
import AuthGate from './auth/AuthGate';
import AccountButton from './auth/AccountButton';
import { ActiveSessionProvider } from './session/ActiveSessionContext';
import NowScreen from './screens/NowScreen';
import PlanScreen from './screens/PlanScreen';
import CrewScreen from './screens/CrewScreen';
import MusicScreen from './screens/MusicScreen';
import ProfileScreen from './screens/ProfileScreen';
import PackPlaybackFollower from './components/PackPlaybackFollower';
import KitGate from './components/KitGate';
import AppBoundary from './components/AppBoundary';
import EnvSetupScreen from './components/EnvSetupScreen';
import { missingRequiredEnv } from './config/env';

export type ShellTab = 'now' | 'plan' | 'crew' | 'music';

const TABS: { id: ShellTab; label: string; Icon: typeof Home }[] = [
  { id: 'now', label: 'NOW', Icon: Home },
  { id: 'plan', label: 'PLAN', Icon: Route },
  { id: 'crew', label: 'CREW', Icon: Users },
  { id: 'music', label: 'MUSIC', Icon: Music2 },
];

function Shell() {
  const [activeTab, setActiveTab] = useState<ShellTab>('now');
  const [profileOpen, setProfileOpen] = useState(false);
  // When Profile is opened from the MUSIC tab's Apple Music button,
  // Profile mounts with its music connect modal already open. The flag
  // is cleared whenever the modal closes or Profile closes, so opening
  // Profile from the @username pill never shows the modal.
  const [profileMusicModalOpen, setProfileMusicModalOpen] = useState(false);
  // Tabs mount on first visit and then STAY mounted, hidden with
  // display:none. Unmounting on switch wiped every screen's state:
  // the open pack session, music search results, and mid-ride stats.
  const [visited, setVisited] = useState<ReadonlySet<ShellTab>>(
    () => new Set<ShellTab>(['now'])
  );
  const showTab = (tab: ShellTab) => {
    setVisited((prev) =>
      prev.has(tab) ? prev : new Set(prev).add(tab)
    );
    setActiveTab(tab);
  };
  return (
    <SafeAreaView className="flex-1 bg-ink">
      <PackPlaybackFollower />
      <StatusBar style="light" />
      <View className="flex-row items-center justify-between border-b border-line px-5 py-3.5">
        <Text className="text-[17px] font-bold tracking-[3px] text-fog">
          PACELOCK
        </Text>
        <AccountButton onOpenProfile={() => setProfileOpen(true)} />
      </View>
      <View className="flex-1">
        {visited.has('now') && (
          <View className={activeTab === 'now' ? 'flex-1' : 'hidden'}>
            <NowScreen onNavigate={showTab} />
          </View>
        )}
        {visited.has('plan') && (
          <View className={activeTab === 'plan' ? 'flex-1' : 'hidden'}>
            <PlanScreen onNavigate={showTab} isActive={activeTab === 'plan'} />
          </View>
        )}
        {visited.has('crew') && (
          <View className={activeTab === 'crew' ? 'flex-1' : 'hidden'}>
            <CrewScreen />
          </View>
        )}
        {visited.has('music') && (
          <View className={activeTab === 'music' ? 'flex-1' : 'hidden'}>
            <MusicScreen
              isActive={activeTab === 'music'}
              onOpenMusicAccount={() => {
                setProfileOpen(true);
                setProfileMusicModalOpen(true);
              }}
            />
          </View>
        )}
      </View>
      <View className="flex-row border-t border-line bg-panel">
        {TABS.map(({ id, label, Icon }) => {
          const active = activeTab === id;
          return (
            <Pressable
              key={id}
              className="flex-1 items-center py-3"
              onPress={() => showTab(id)}
            >
              <Icon size={20} color={active ? '#34D399' : '#8A93A6'} />
              <Text
                className={`mt-1 font-mono text-[11px] ${active ? 'text-accent' : 'text-muted'}`}
              >
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {profileOpen && (
        <View className="absolute inset-0 z-10 bg-ink">
          <ProfileScreen
            onClose={() => {
              setProfileOpen(false);
              setProfileMusicModalOpen(false);
            }}
            musicModalOpen={profileMusicModalOpen}
            onCloseMusicModal={() => setProfileMusicModalOpen(false)}
          />
        </View>
      )}
    </SafeAreaView>
  );
}

export default function App() {
  // Missing .env values stop here with instructions instead of
  // surfacing later as dead screens (see src/config/env.ts).
  if (missingRequiredEnv.length > 0) {
    return (
      <SafeAreaProvider>
        <EnvSetupScreen missing={missingRequiredEnv} />
      </SafeAreaProvider>
    );
  }
  return (
    <AppBoundary>
      <KitGate>
        <SafeAreaProvider>
          <AuthProvider>
            <ActiveSessionProvider>
              <AuthGate>
                <Shell />
              </AuthGate>
            </ActiveSessionProvider>
          </AuthProvider>
        </SafeAreaProvider>
      </KitGate>
    </AppBoundary>
  );
}
