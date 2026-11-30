import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { appleMusicProvider } from '../music/providers/AppleMusicProvider';

/**
 * Startup gate for the one dangerous operation in the app: the
 * first MusicKit load. Loading the kit hides the Expo `process`
 * global for seconds (see AppleMusicProvider), and any component
 * that renders inside that window can throw reading process.env
 * and take the whole tree down. That load used to happen lazily,
 * from whichever screen first asked about Apple Music, while the
 * rest of the app was live and re-rendering around it.
 *
 * The gate runs it exactly once, up front: while it is in flight
 * the only thing on screen is this static splash, which never
 * re-renders, so no render can land in the hidden-process window.
 * When it settles, the provider has restored the global (all of its
 * load paths do) and the shell mounts with the kit already loaded,
 * so playback calls from then on never hide the global again. The
 * only remaining hide is connect()'s authorize, which is
 * user-driven on a mostly static screen, with the AppBoundary as
 * the net.
 *
 * For anyone who has not connected Apple Music before, the check
 * resolves immediately without loading anything. The gate opens
 * only when the restore has actually settled, never on a timer:
 * opening early would mount the shell while `process` may still
 * be hidden, and every render then throws (the wrap-jsx runtime
 * reads process.env on every element). The load is time-bounded
 * end to end (15s script wait, 5s configure poll, 15s configure
 * cap), so settling is guaranteed; a 45 second escape hatch
 * remains in case something unforeseen still wedges it.
 *
 * The splash uses inline styles only, like the boundary fallback:
 * it must stay renderable in exactly the conditions it guards.
 */
export default function KitGate({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let live = true;
    const backstop = new Promise<void>((resolve) => {
      setTimeout(resolve, 45_000);
    });
    void Promise.race([
      appleMusicProvider
        .getAuthState()
        .then(() => {})
        .catch(() => {}),
      backstop,
    ]).then(() => {
      if (live) setReady(true);
    });
    return () => {
      live = false;
    };
  }, []);

  if (!ready) {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: '#0B0F0C',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 24,
        }}
      >
        <Text
          style={{
            color: '#E7EFE9',
            fontSize: 20,
            fontWeight: '700',
            letterSpacing: 2,
          }}
        >
          PACELOCK
        </Text>
        <Text style={{ color: '#8FA398', fontSize: 13, marginTop: 10 }}>
          Loading…
        </Text>
      </View>
    );
  }
  return <>{children}</>;
}
