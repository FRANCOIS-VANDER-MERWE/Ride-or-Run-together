import React from 'react';
import { Pressable, Text, View } from 'react-native';

/**
 * Root error boundary, aimed at one specific failure: loading
 * MusicKit hides the Expo `process` global for a few seconds (see
 * AppleMusicProvider), and a component that renders inside that
 * window can throw reading process.env (NativeWind's JSX runtime
 * does). Without a boundary, that throw unmounts the whole tree and
 * the user is stuck on a blank white page.
 *
 * When the caught error happened while `process` is missing, the
 * boundary waits for the provider to restore it (every hide now has
 * a finally-guarded restore) and then remounts the app by itself.
 * Any other error gets a plain fallback with the message and a
 * reload button. The fallback screens use inline styles only, on
 * purpose: className styling is one of the things that can crash
 * while `process` is hidden, so the boundary cannot rely on it.
 */
interface AppBoundaryState {
  error: Error | null;
  waitingForProcess: boolean;
}

export default class AppBoundary extends React.Component<
  { children: React.ReactNode },
  AppBoundaryState
> {
  state: AppBoundaryState = { error: null, waitingForProcess: false };

  private timer: ReturnType<typeof setInterval> | null = null;

  private waitedMs = 0;

  static getDerivedStateFromError(error: Error): Partial<AppBoundaryState> {
    const processMissing =
      typeof (globalThis as { process?: unknown }).process === 'undefined';
    return { error, waitingForProcess: processMissing };
  }

  componentDidCatch(): void {
    if (this.state.waitingForProcess) this.startWaiting();
  }

  componentWillUnmount(): void {
    this.stopWaiting();
  }

  private startWaiting(): void {
    this.stopWaiting();
    this.waitedMs = 0;
    this.timer = setInterval(() => {
      this.waitedMs += 300;
      const restored =
        typeof (globalThis as { process?: unknown }).process !== 'undefined';
      if (restored || this.waitedMs > 30_000) {
        this.stopWaiting();
        this.setState({ error: null, waitingForProcess: false });
      }
    }, 300);
  }

  private stopWaiting(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private reload = (): void => {
    const loc = (globalThis as { location?: Location }).location;
    if (loc?.reload) loc.reload();
    else this.setState({ error: null, waitingForProcess: false });
  };

  render(): React.ReactNode {
    const { error, waitingForProcess } = this.state;
    if (!error) return this.props.children;
    if (waitingForProcess) {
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
          <Text style={{ color: '#E7EFE9', fontSize: 16 }}>
            Loading Apple Music…
          </Text>
          <Text
            style={{
              color: '#8FA398',
              fontSize: 13,
              marginTop: 8,
              textAlign: 'center',
            }}
          >
            The app will pick up right where it left off.
          </Text>
        </View>
      );
    }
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
        <Text style={{ color: '#E7EFE9', fontSize: 17, fontWeight: '600' }}>
          Something crashed
        </Text>
        <Text
          style={{
            color: '#8FA398',
            fontSize: 13,
            marginTop: 10,
            textAlign: 'center',
          }}
        >
          {error.message}
        </Text>
        <Pressable
          onPress={this.reload}
          style={{
            marginTop: 20,
            borderWidth: 1,
            borderColor: '#35D07F',
            borderRadius: 999,
            paddingHorizontal: 18,
            paddingVertical: 9,
          }}
        >
          <Text style={{ color: '#35D07F', fontSize: 14 }}>Reload the app</Text>
        </Pressable>
      </View>
    );
  }
}
