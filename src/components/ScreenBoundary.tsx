/**
 * Last-resort error boundary for a tab screen. A render throw in a
 * screen used to unmount the whole app into a white page (the ride
 * screen did this when a render landed inside the MusicKit process
 * swap window). The boundary keeps the shell and tab bar alive,
 * shows what happened, and offers a remount of just that screen.
 * The fallback uses plain style objects, not className, so it can
 * still render even if the styling runtime is what just failed.
 */
import React from 'react';
import { Pressable, Text, View } from 'react-native';

interface Props {
  label: string;
  children: React.ReactNode;
}

interface State {
  error: Error | null;
}

export default class ScreenBoundary extends React.Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error): void {
    console.error(`[${this.props.label}] screen crashed:`, error);
  }

  render(): React.ReactNode {
    if (this.state.error) {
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
            The {this.props.label} screen hit a problem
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
            <Text style={{ color: '#0A0C10', fontSize: 15, fontWeight: '700' }}>
              Reload this screen
            </Text>
          </Pressable>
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
