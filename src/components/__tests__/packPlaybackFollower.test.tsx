import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ride } from '../../../tests/fixtures';

const m = vi.hoisted(() => ({
  userId: 'dj-user',
  session: null as any,
  change: null as (() => void) | null,
  fetchPlaybackState: vi.fn(),
  fetchSessionQueueWithTracks: vi.fn(),
  updatePlaybackState: vi.fn(),
  publishNowPlaying: vi.fn(),
  provider: {
    getAuthState: vi.fn(),
    getSnapshot: vi.fn(),
    playTrack: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
  },
}));

vi.mock('../../auth/AuthProvider', () => ({
  useAuth: () => ({ user: m.userId ? { id: m.userId } : null }),
}));

vi.mock('../../session/ActiveSessionContext', () => ({
  useActiveSession: () => ({ activeSession: m.session }),
}));

vi.mock('../../services/musicDataService', () => ({
  fetchPlaybackState: (...args: unknown[]) => m.fetchPlaybackState(...args),
  fetchSessionQueueWithTracks: (...args: unknown[]) =>
    m.fetchSessionQueueWithTracks(...args),
  updatePlaybackState: (...args: unknown[]) => m.updatePlaybackState(...args),
  publishNowPlaying: (...args: unknown[]) => m.publishNowPlaying(...args),
}));

vi.mock('../../services/supabaseClient', () => ({
  subscribeToTableChanges: (_table: unknown, options: { onChange: () => void }) => {
    m.change = options.onChange;
    return null;
  },
  supabase: null,
}));

vi.mock('../../music/providers/AppleMusicProvider', () => ({
  appleMusicProvider: m.provider,
}));

import PackPlaybackFollower, {
  clearPackAutoplayBlocked,
  isPackAutoplayBlocked,
} from '../PackPlaybackFollower';

let root: ReactTestRenderer | null = null;

const queueEntry = (itemId: string, appleId: string, title = 'Track') => ({
  item: { queue_item_id: itemId },
  track: {
    track_id: `t-${appleId}`,
    provider: 'apple_music' as const,
    provider_track_id: appleId,
    title,
    artist: 'Artist',
    album: 'Album',
    duration_ms: 180_000,
    artwork_url: 'https://example.com/art.jpg',
    created_at: new Date().toISOString(),
  },
});

const playbackRow = (overrides: Record<string, unknown> = {}) => ({
  session_id: 'A',
  current_item_id: 'item-1',
  dj_user_id: 'dj-user',
  is_playing: true,
  position_ms: 0,
  duck_for_voice: false,
  position_updated_at: new Date().toISOString(),
  ...overrides,
});

const emptySnap = () => ({
  trackKey: null,
  isPlaying: false,
  isBuffering: false,
  positionMs: 0,
  durationMs: null,
  kind: null,
});

async function flushMicrotasks() {
  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve();
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  clearPackAutoplayBlocked();
  m.userId = 'dj-user';
  m.session = { ...ride('A'), status: 'active' };
  m.change = null;
  m.fetchSessionQueueWithTracks.mockResolvedValue([
    queueEntry('item-1', 'apple-1', 'Song One'),
  ]);
  m.provider.getAuthState.mockResolvedValue({
    isConnected: true,
    isPremiumOrSubscribed: true,
    userDisplayName: 'Apple Music account',
    expiresAtMs: null,
  });
  m.provider.getSnapshot.mockResolvedValue(emptySnap());
  m.provider.playTrack.mockResolvedValue('musickit');
  m.provider.pause.mockResolvedValue(undefined);
  m.provider.resume.mockResolvedValue(undefined);
});

afterEach(async () => {
  if (root) {
    await act(async () => {
      root!.unmount();
    });
    root = null;
  }
  clearPackAutoplayBlocked();
});

test('DJ resumes fresh pack track automatically after restart without publishing state', async () => {
  m.fetchPlaybackState.mockResolvedValue(playbackRow({ dj_user_id: 'dj-user' }));

  await act(async () => {
    root = create(React.createElement(PackPlaybackFollower));
    await flushMicrotasks();
  });

  expect(m.provider.playTrack).toHaveBeenCalledTimes(1);
  expect(m.provider.playTrack).toHaveBeenCalledWith(
    expect.objectContaining({
      title: 'Song One',
      providerIds: { apple: 'apple-1' },
    }),
    0
  );
  expect(m.updatePlaybackState).not.toHaveBeenCalled();
  expect(m.publishNowPlaying).not.toHaveBeenCalled();
});

test('DJ stays silent on stale state after restart, then loads track once play restamps timestamp', async () => {
  const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
  m.fetchPlaybackState.mockResolvedValue(
    playbackRow({
      dj_user_id: 'dj-user',
      is_playing: true,
      position_updated_at: twoHoursAgo,
    })
  );

  await act(async () => {
    root = create(React.createElement(PackPlaybackFollower));
    await flushMicrotasks();
  });
  expect(m.provider.playTrack).not.toHaveBeenCalled();

  // Play press flips/updates is_playing and restamps position_updated_at.
  m.fetchPlaybackState.mockResolvedValue(
    playbackRow({
      dj_user_id: 'dj-user',
      is_playing: true,
      position_updated_at: new Date().toISOString(),
    })
  );
  await act(async () => {
    m.change?.();
    await flushMicrotasks();
  });

  expect(m.provider.playTrack).toHaveBeenCalledTimes(1);
  expect(m.provider.playTrack).toHaveBeenCalledWith(
    expect.objectContaining({ providerIds: { apple: 'apple-1' } }),
    0
  );
  expect(m.updatePlaybackState).not.toHaveBeenCalled();
});

test('DJ playing a different track locally is NOT overridden by persisted pack state', async () => {
  m.fetchPlaybackState.mockResolvedValue(playbackRow({ dj_user_id: 'dj-user' }));
  m.provider.getSnapshot.mockResolvedValue({
    trackKey: 'apple-other',
    isPlaying: true,
    isBuffering: false,
    positionMs: 12_000,
    durationMs: 200_000,
    kind: 'musickit',
  });

  await act(async () => {
    root = create(React.createElement(PackPlaybackFollower));
    await flushMicrotasks();
  });

  expect(m.provider.playTrack).not.toHaveBeenCalled();
  expect(m.provider.resume).not.toHaveBeenCalled();
  expect(m.provider.pause).not.toHaveBeenCalled();
});

test('non-DJ follower still switches tracks when DJ changes the pack song', async () => {
  m.userId = 'follower-user';
  m.fetchPlaybackState.mockResolvedValue(playbackRow({ dj_user_id: 'dj-user' }));
  m.provider.getSnapshot.mockResolvedValue({
    trackKey: 'apple-old',
    isPlaying: true,
    isBuffering: false,
    positionMs: 15_000,
    durationMs: 200_000,
    kind: 'musickit',
  });

  await act(async () => {
    root = create(React.createElement(PackPlaybackFollower));
    await flushMicrotasks();
  });

  expect(m.provider.playTrack).toHaveBeenCalledTimes(1);
  expect(m.provider.playTrack).toHaveBeenCalledWith(
    expect.objectContaining({ providerIds: { apple: 'apple-1' } }),
    0
  );
  expect(m.updatePlaybackState).not.toHaveBeenCalled();
});

test('failed cold-start autoplay marks session blocked and retries playTrack instead of no-op resume', async () => {
  m.fetchPlaybackState.mockResolvedValue(playbackRow({ dj_user_id: 'dj-user' }));
  m.provider.playTrack.mockRejectedValueOnce(new Error('NotAllowedError'));

  await act(async () => {
    root = create(React.createElement(PackPlaybackFollower));
    await flushMicrotasks();
  });

  expect(m.provider.playTrack).toHaveBeenCalledTimes(1);
  expect(isPackAutoplayBlocked('A')).toBe(true);

  // Even if AppleMusicProvider recorded currentTrack before throwing,
  // kind stays null because playback never started.
  m.provider.getSnapshot.mockResolvedValue({
    trackKey: 'apple-1',
    isPlaying: false,
    isBuffering: false,
    positionMs: 0,
    durationMs: 180_000,
    kind: null,
  });
  m.provider.playTrack.mockResolvedValueOnce('musickit');

  await act(async () => {
    m.change?.();
    await flushMicrotasks();
  });

  expect(m.provider.resume).not.toHaveBeenCalled();
  expect(m.provider.playTrack).toHaveBeenCalledTimes(2);
  expect(isPackAutoplayBlocked('A')).toBe(false);
});

test('pauses when shared state switches to paused and resumes when loaded locally', async () => {
  m.fetchPlaybackState.mockResolvedValue(
    playbackRow({ dj_user_id: 'dj-user', is_playing: false })
  );
  m.provider.getSnapshot.mockResolvedValue({
    trackKey: 'apple-1',
    isPlaying: true,
    isBuffering: false,
    positionMs: 30_000,
    durationMs: 180_000,
    kind: 'musickit',
  });

  await act(async () => {
    root = create(React.createElement(PackPlaybackFollower));
    await flushMicrotasks();
  });
  expect(m.provider.pause).toHaveBeenCalledTimes(1);

  m.fetchPlaybackState.mockResolvedValue(
    playbackRow({ dj_user_id: 'dj-user', is_playing: true })
  );
  m.provider.getSnapshot.mockResolvedValue({
    trackKey: 'apple-1',
    isPlaying: false,
    isBuffering: false,
    positionMs: 30_000,
    durationMs: 180_000,
    kind: 'musickit',
  });

  await act(async () => {
    m.change?.();
    await flushMicrotasks();
  });
  expect(m.provider.resume).toHaveBeenCalledTimes(1);
  expect(m.provider.playTrack).not.toHaveBeenCalled();
});
