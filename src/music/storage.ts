// src/music/storage.ts
// Tiny key/value store for auth tokens: SecureStore on native, localStorage
// on web, in-memory as a last resort. Tokens never go in AsyncStorage or
// in the repo.

import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

const memory = new Map<string, string>();

export async function storageGet(key: string): Promise<string | null> {
  if (Platform.OS === 'web') {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return memory.get(key) ?? null;
    }
  }
  try {
    return await SecureStore.getItemAsync(key);
  } catch {
    return memory.get(key) ?? null;
  }
}

export async function storageSet(key: string, value: string): Promise<void> {
  memory.set(key, value);
  if (Platform.OS === 'web') {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // memory fallback already set
    }
    return;
  }
  try {
    await SecureStore.setItemAsync(key, value);
  } catch {
    // memory fallback already set
  }
}

export async function storageDelete(key: string): Promise<void> {
  memory.delete(key);
  if (Platform.OS === 'web') {
    try {
      window.localStorage.removeItem(key);
    } catch {
      // nothing to do
    }
    return;
  }
  try {
    await SecureStore.deleteItemAsync(key);
  } catch {
    // nothing to do
  }
}

// One-time Apple Music onboarding screen (shown after sign-up).
// The provider's connected state is in-memory only, so this flag is
// what keeps the screen from reappearing after a restart.
export const MUSIC_ONBOARDING_KEY = 'pacelock.musicOnboarding.v1';

export async function hasSeenMusicOnboarding(): Promise<boolean> {
  return (await storageGet(MUSIC_ONBOARDING_KEY)) === '1';
}

export async function setMusicOnboardingSeen(): Promise<void> {
  await storageSet(MUSIC_ONBOARDING_KEY, '1');
}

// Persisted connected state: whether the user has connected Apple
// Music, so a reload / restart can restore it. Unlike the provider's
// in-memory authState, this survives the app closing. It records only
// that the user connected — on web the live authorization is still
// re-checked against MusicKit before the state is restored.
export const MUSIC_CONNECTED_KEY = 'pacelock.musicConnected.v1';

export async function getMusicConnected(): Promise<boolean> {
  return (await storageGet(MUSIC_CONNECTED_KEY)) === '1';
}

export async function setMusicConnected(value: boolean): Promise<void> {
  if (value) {
    await storageSet(MUSIC_CONNECTED_KEY, '1');
  } else {
    await storageDelete(MUSIC_CONNECTED_KEY);
  }
}
