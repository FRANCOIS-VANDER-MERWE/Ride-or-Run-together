/**
 * Last-resort error boundary for a screen, and one around the whole
 * shell. A render throw used to unmount the whole app into a white
 * page. The known throw is the MusicKit one: loading MusicKit hides
 * the Expo `process` global, and a render landing in that window
 * crashes the styling runtime reading process.env. When the
 * boundary catches an error while `process` is missing, it waits
 * for the global to come back and remounts on its own; any other
 * error waits for the reload button. The fallback uses plain style
 * objects, not className, so it can still render even if the
 * styling runtime is what just failed.
 */
import React from 'react';
import { Pressable, Text, View } from 'react-native';

interface Props {
  label: string;
  children: React.ReactNode;
}

interface State {
  error: Error | null;
  autoRecovering: boolean;
}

function processIsPresent(): boolean {
  return typeof (globalThis as { process?: unknown }).process !== 'undefined';
}

export default class ScreenBoundary extends React.Component<Props, State> {
  state: State = { error: null, autoRecovering: false };

  private recoverTimer: ReturnType<typeof setInterval> | null = null;

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error): void {
    console.error(`[${this.props.label}] screen crashed:`, error);
    if (!processIsPresent()) {
      // The MusicKit hidden-process window is the likely cause.
      // loadKitOnce always restores the global when it settles, so
      // poll for it and remount once it is back.
      this.setState({ autoRecovering: true });
      this.recoverTimer = setInterval(() => {
        if (processIsPresent()) {
          this.stopRecoverTimer();
          this.setState({ error: null, autoRecovering: false });
        }
      }, 400);
    }
  }

  componentWillUnmount(): void {
    this.stopRecoverTimer();
  }

  private stopRecoverTimer(): void {
    if (this.recoverTimer) {
      clearInterval(this.recoverTimer);
      this.recoverTimer = null;
    }
  }

  render(): React.ReactNode {
    if (this.state.error) {
      const title =
        this.props.label === 'app'
          ? 'The app hit a problem'
          : `The ${this.props.label} screen hit a problem`;
      return (
        <View
          style={{
            flex: 1,
            backgroundColor: '#0A0C10',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 24,
          }}
        >
          <Text
            style={{
              color: '#E8EAF0',
              fontSize: 20,
              fontWeight: '600',
              textAlign: 'center',
            }}
          >
            {title}
          </Text>
          <Text
            style={{
              color: '#8A93A6',
              fontSize: 14,
              lineHeight: 20,
              textAlign: 'center',
              marginTop: 8,
            }}
          >
            {this.state.error.message}
          </Text>
          {this.state.autoRecovering ? (
            <Text
              style={{
                color: '#8A93A6',
                fontSize: 13,
                textAlign: 'center',
                marginTop: 16,
              }}
            >
              Recovering on its own in a moment.
            </Text>
          ) : (
            <Pressable
              onPress={() => this.setState({ error: null })}
              style={{
                marginTop: 20,
                backgroundColor: '#D4FF00',
                borderRadius: 999,
                paddingVertical: 12,
                paddingHorizontal: 24,
              }}
            >
              <Text
                style={{ color: '#0A0C10', fontSize: 15, fontWeight: '700' }}
              >
                Reload this screen
              </Text>
            </Pressable>
          )}
          <Text
            style={{
              color: '#8A93A6',
              fontSize: 12,
              textAlign: 'center',
              marginTop: 12,
            }}
          >
            The rest of the app is still running. You can also switch tabs.
          </Text>
        </View>
      );
    }
    return this.props.children;
  }
}
