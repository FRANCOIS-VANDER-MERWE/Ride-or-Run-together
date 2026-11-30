import React from 'react';
import { Pressable, Text, View } from 'react-native';

/**
 * Root error boundary.
 *
 * Its fallback is built with React.createElement, never JSX, on
 * purpose. Every JSX element in this app is compiled through
 * NativeWind's wrap-jsx runtime, whose first act on every element
 * creation is reading `process.env.NODE_ENV`. During a MusicKit
 * load the Expo `process` global is hidden (see
 * AppleMusicProvider), so in that window ANY JSX render throws
 * "undefined is not an object (evaluating 'process.env')",
 * including a JSX fallback rendered by this boundary, which is
 * why a caught error still ended in a blank white page.
 * createElement calls the components directly and bypasses the
 * JSX runtime entirely, so these screens stay renderable in
 * exactly the conditions they guard, on web and native alike.
 *
 * When the caught error happened while `process` is missing, the
 * boundary waits for the provider to restore it (every load path
 * restores, and the load itself is time-bounded) and then
 * remounts the app by itself. Any other error gets the same
 * fallback with a reload button.
 */
interface AppBoundaryState {
  error: Error | null;
  waitingForProcess: boolean;
}

const BG = '#0B0F0C';
const FG = '#E7EFE9';
const MUTED = '#8FA398';
const ACCENT = '#35D07F';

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
      if (restored || this.waitedMs > 45_000) {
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
      return React.createElement(
        View,
        {
          style: {
            flex: 1,
            backgroundColor: BG,
            alignItems: 'center',
            justifyContent: 'center',
            padding: 24,
          },
        },
        React.createElement(
          Text,
          { style: { color: FG, fontSize: 16 } },
          'Loading Apple Music…'
        ),
        React.createElement(
          Text,
          {
            style: {
              color: MUTED,
              fontSize: 13,
              marginTop: 8,
              textAlign: 'center',
            },
          },
          'The app will pick up right where it left off.'
        )
      );
    }
    return React.createElement(
      View,
      {
        style: {
          flex: 1,
          backgroundColor: BG,
          alignItems: 'center',
          justifyContent: 'center',
          padding: 24,
        },
      },
      React.createElement(
        Text,
        { style: { color: FG, fontSize: 17, fontWeight: '600' } },
        'Something crashed'
      ),
      React.createElement(
        Text,
        {
          style: {
            color: MUTED,
            fontSize: 13,
            marginTop: 10,
            textAlign: 'center',
          },
        },
        error.message
      ),
      React.createElement(
        Pressable,
        {
          onPress: this.reload,
          style: {
            marginTop: 20,
            borderWidth: 1,
            borderColor: ACCENT,
            borderRadius: 999,
            paddingHorizontal: 18,
            paddingVertical: 9,
          },
        },
        React.createElement(
          Text,
          { style: { color: ACCENT, fontSize: 14 } },
          'Reload the app'
        )
      )
    );
  }
}
