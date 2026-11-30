import React, { createElement as rawCreateElement } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { restoreProcessGlobal } from '../music/providers/AppleMusicProvider';

/**
 * Root error boundary.
 *
 * Its fallback MUST NOT go through NativeWind's wrap-jsx runtime
 * OR through react-native-web primitives while `globalThis.process`
 * is hidden during a MusicKit load/authorize:
 *
 * 1. NativeWind's Babel plugin (`react-native-css-interop/babel`)
 *    rewrites BOTH JSX and `React.createElement(...)` /
 *    `createElement(...)` into `createInteropElement(...)`, which
 *    calls `wrap-jsx.js` and reads `process.env.NODE_ENV` on every
 *    element. Importing `createElement` under an alias
 *    (`rawCreateElement`) bypasses that AST rewrite so the call
 *    reaches `react.createElement` directly.
 * 2. On web, `react-native-web`'s `View`, `useElementLayout`, and
 *    `StyleSheet` compiler ALSO read `process.env.NODE_ENV` at
 *    render time in dev mode. Rendering plain DOM elements (`div` /
 *    `button`) via `rawCreateElement` on web bypasses both
 *    `wrap-jsx` and `react-native-web` entirely so the fallback
 *    stays renderable even when `globalThis.process === undefined`.
 *
 * When the caught error happened while `process` is missing, the
 * boundary waits for the provider to restore it (every load path
 * restores, and the load itself is time-bounded) and then remounts
 * the app by itself. Any other error gets the same fallback with a
 * reload button.
 */
interface AppBoundaryState {
  error: Error | null;
  waitingForProcess: boolean;
}

const BG = '#0B0F0C';
const FG = '#E7EFE9';
const MUTED = '#8FA398';
const ACCENT = '#35D07F';
const WEB_FONT =
  'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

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
        if (!restored) restoreProcessGlobal();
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
    if (Platform.OS === 'web') {
      const containerStyle: React.CSSProperties = {
        flex: 1,
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: BG,
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
        boxSizing: 'border-box',
        fontFamily: WEB_FONT,
      };
      if (waitingForProcess) {
        return rawCreateElement(
          'div',
          { style: containerStyle },
          rawCreateElement(
            'div',
            { style: { color: FG, fontSize: 16 } },
            'Loading Apple Music…'
          ),
          rawCreateElement(
            'div',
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
      return rawCreateElement(
        'div',
        { style: containerStyle },
        rawCreateElement(
          'div',
          { style: { color: FG, fontSize: 17, fontWeight: 600 } },
          'Something crashed'
        ),
        rawCreateElement(
          'div',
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
        rawCreateElement(
          'button',
          {
            type: 'button',
            onClick: this.reload,
            style: {
              marginTop: 20,
              border: `1px solid ${ACCENT}`,
              borderRadius: 999,
              padding: '9px 18px',
              backgroundColor: 'transparent',
              color: ACCENT,
              fontSize: 14,
              cursor: 'pointer',
              fontFamily: WEB_FONT,
            },
          },
          'Reload the app'
        )
      );
    }
    if (waitingForProcess) {
      return rawCreateElement(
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
        rawCreateElement(
          Text,
          { style: { color: FG, fontSize: 16 } },
          'Loading Apple Music…'
        ),
        rawCreateElement(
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
    return rawCreateElement(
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
      rawCreateElement(
        Text,
        { style: { color: FG, fontSize: 17, fontWeight: '600' } },
        'Something crashed'
      ),
      rawCreateElement(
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
      rawCreateElement(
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
        rawCreateElement(
          Text,
          { style: { color: ACCENT, fontSize: 14 } },
          'Reload the app'
        )
      )
    );
  }
}
