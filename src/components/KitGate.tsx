import React, {
  createElement as rawCreateElement,
  Fragment,
  useEffect,
  useState,
} from 'react';
import { Platform, Text, View } from 'react-native';
import {
  appleMusicProvider,
  restoreProcessGlobal,
} from '../music/providers/AppleMusicProvider';

/**
 * Startup gate for the one dangerous operation in the app: the
 * first MusicKit load. Loading the kit hides the Expo `process`
 * global for seconds (see AppleMusicProvider), and any component
 * that renders inside that window can throw reading process.env
 * and take the whole tree down.
 *
 * The gate MUST sit above SafeAreaProvider, AuthProvider, and
 * ActiveSessionProvider (directly inside AppBoundary). Mounting
 * those providers above the gate let their startup effects
 * (Supabase getSession/syncProfile, membership refresh, safe-area
 * layout updates) trigger re-renders mid-load while `process` was
 * hidden, deterministically crashing cold starts.
 *
 * The splash uses an aliased `createElement` import (which
 * NativeWind's Babel plugin does not rewrite to
 * createInteropElement) and plain DOM elements on web (avoiding
 * react-native-web's dev-mode process.env.NODE_ENV checks), so
 * even a forced re-render mid-load stays safe.
 *
 * For anyone who has not connected Apple Music before, the check
 * resolves immediately without loading anything. The load is
 * time-bounded end to end (15s script wait, 5s configure poll,
 * 15s configure cap), and a 45 second escape hatch restores
 * `process` before opening the gate if anything unforeseen stalls.
 */
export default function KitGate({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let live = true;
    let backstopTimer: ReturnType<typeof setTimeout> | null = null;
    const backstop = new Promise<void>((resolve) => {
      backstopTimer = setTimeout(resolve, 45_000);
    });
    void Promise.race([
      appleMusicProvider
        .getAuthState()
        .then(() => {})
        .catch(() => {}),
      backstop,
    ]).then(() => {
      if (backstopTimer !== null) {
        clearTimeout(backstopTimer);
        backstopTimer = null;
      }
      restoreProcessGlobal();
      if (live) setReady(true);
    });
    return () => {
      live = false;
      if (backstopTimer !== null) {
        clearTimeout(backstopTimer);
        backstopTimer = null;
      }
    };
  }, []);

  if (!ready) {
    if (Platform.OS === 'web') {
      return rawCreateElement(
        'div',
        {
          style: {
            flex: 1,
            minHeight: '100vh',
            display: 'flex',
            flexDirection: 'column',
            backgroundColor: '#0B0F0C',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 24,
            boxSizing: 'border-box',
            fontFamily:
              'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
          },
        },
        rawCreateElement(
          'div',
          {
            style: {
              color: '#E7EFE9',
              fontSize: 20,
              fontWeight: 700,
              letterSpacing: 2,
            },
          },
          'PACELOCK'
        ),
        rawCreateElement(
          'div',
          { style: { color: '#8FA398', fontSize: 13, marginTop: 10 } },
          'Loading…'
        )
      );
    }
    return rawCreateElement(
      View,
      {
        style: {
          flex: 1,
          backgroundColor: '#0B0F0C',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 24,
        },
      },
      rawCreateElement(
        Text,
        {
          style: {
            color: '#E7EFE9',
            fontSize: 20,
            fontWeight: '700',
            letterSpacing: 2,
          },
        },
        'PACELOCK'
      ),
      rawCreateElement(
        Text,
        { style: { color: '#8FA398', fontSize: 13, marginTop: 10 } },
        'Loading…'
      )
    );
  }
  return rawCreateElement(Fragment, null, children);
}
