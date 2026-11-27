import React from 'react';
import { Pressable, TextInput } from 'react-native';
import { act, create, type ReactTestRenderer, type ReactTestInstance } from 'react-test-renderer';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ride } from '../../../tests/fixtures';

const m = vi.hoisted(() => ({
  current: null as any,
  refreshActive: vi.fn(),
  invites: vi.fn(),
  session: vi.fn(),
  respondInvite: vi.fn(),
  friends: vi.fn(),
  requests: vi.fn(),
  respondRequest: vi.fn(),
  remove: vi.fn(),
  profile: vi.fn(),
  route: vi.fn(),
  outgoing: vi.fn(),
  send: vi.fn(),
  search: vi.fn(),
  cancel: vi.fn(),
}));
vi.mock('../../auth/AuthProvider', () => ({ useAuth: () => ({ configured: true, user: { id: 'me' } }) }));
vi.mock('../../session/ActiveSessionContext', () => ({
  useActiveSession: () => ({ activeSession: m.current, refreshActiveSession: m.refreshActive, membershipLoading: false, membershipError: null }),
}));
vi.mock('../../services/sessionsService', () => ({
  MEMBERSHIP_CONFLICT_MESSAGE: 'You are already in a session.',
  fetchMyInvites: (...x: unknown[]) => m.invites(...x),
  fetchSession: (...x: unknown[]) => m.session(...x),
  respondToInvite: (...x: unknown[]) => m.respondInvite(...x),
}));
vi.mock('../../services/friendsService', () => ({
  fetchFriends: (...x: unknown[]) => m.friends(...x),
  fetchIncomingRequests: (...x: unknown[]) => m.requests(...x),
  respondToFriendRequest: (...x: unknown[]) => m.respondRequest(...x),
  removeFriend: (...x: unknown[]) => m.remove(...x),
  fetchOutgoingRequests: (...x: unknown[]) => m.outgoing(...x),
  sendFriendRequest: (...x: unknown[]) => m.send(...x),
  cancelFriendRequest: (...x: unknown[]) => m.cancel(...x),
}));
vi.mock('../../services/profilesService', () => ({
  fetchProfile: (...x: unknown[]) => m.profile(...x),
  searchProfilesByUsername: (...x: unknown[]) => m.search(...x),
}));
vi.mock('../../services/rideDataService', () => ({ fetchRoute: (...x: unknown[]) => m.route(...x) }));
vi.mock('../../services/supabaseClient', () => ({ supabase: null, unsubscribeChannel: async () => {} }));

import CrewScreen, { formatAgo, formatLastActive } from '../CrewScreen';

let root: ReactTestRenderer;
const text = (node: ReactTestInstance | string): string =>
  typeof node === 'string' ? node : node.children.map(text).join('');
const buttons = (label: string) => root.root.findAllByType(Pressable).filter((n) => text(n) === label);
const button = (label: string) => buttons(label)[0];
const screen = () => text(root.root);
const press = async (b: ReactTestInstance) => { await act(async () => { await b.props.onPress(); }); };
const mount = async () => { await act(async () => { root = create(<CrewScreen />); }); };

const friendship = (a: string, b: string, by: string, status = 'accepted') => ({
  user_a_id: a, user_b_id: b, requested_by: by, status, created_at: '', responded_at: null,
});
// A pending request I sent to `id` ('me' sorts after these ids, so it is user_b).
const sent = (id: string, username: string) => ({
  friendship: friendship(id, 'me', 'me', 'pending'),
  friend: { user_id: id, username },
});

beforeEach(() => {
  vi.clearAllMocks();
  m.current = null;
  m.refreshActive.mockResolvedValue(undefined);
  m.invites.mockResolvedValue([{ invite_id: 'inv1', session_id: 'S', invited_by: 'tillman-id', invitee_id: 'me', status: 'pending' }]);
  m.session.mockResolvedValue({ ...ride('S'), title: 'Sunset Ride', host_id: 'tillman-id', route_id: 'r1', status: 'lobby' });
  m.profile.mockImplementation(async (id: string) => ({ user_id: id, username: id.replace('-id', '') }));
  m.route.mockResolvedValue({ route_id: 'r1', distance_m: 12400 });
  m.requests.mockResolvedValue([{ friendship: friendship('me', 'sam-id', 'sam-id', 'pending'), friend: { user_id: 'sam-id', username: 'sam_rides' } }]);
  m.friends.mockResolvedValue([{ friendship: friendship('maya-id', 'me', 'me'), friend: { user_id: 'maya-id', username: 'maya_rides', last_active_at: null } }]);
  m.respondInvite.mockResolvedValue(undefined);
  m.respondRequest.mockResolvedValue(undefined);
  m.remove.mockResolvedValue(undefined);
  m.outgoing.mockResolvedValue([]);
  m.send.mockResolvedValue({});
  m.search.mockResolvedValue([]);
  m.cancel.mockResolvedValue(true);
});
afterEach(async () => { if (root) await act(async () => root.unmount()); });

test('shows who invited you to what, friend requests, and friends', async () => {
  await mount();
  const s = screen();
  expect(s).toContain('INBOX · NEEDS A REPLY · 2');
  expect(s).toContain('Session invite — Sunset Ride');
  expect(s).toContain('From @tillman');
  expect(s).toContain('host @tillman');
  expect(s).toContain('12.4 km');
  expect(s).toContain('Friend request — @sam_rides');
  expect(s).toContain('FRIENDS · 1');
  expect(s).toContain('@maya_rides');
});

test('accepting an invite joins the ride and refreshes the current session', async () => {
  await mount();
  await press(button('Accept & Join'));
  expect(m.respondInvite).toHaveBeenCalledWith(expect.objectContaining({ invite_id: 'inv1' }), 'accepted');
  expect(m.refreshActive).toHaveBeenCalled();
  expect(screen()).toContain('You joined Sunset Ride');
});

test('declining an invite responds declined', async () => {
  await mount();
  await press(buttons('Decline')[0]);
  expect(m.respondInvite).toHaveBeenCalledWith(expect.objectContaining({ invite_id: 'inv1' }), 'declined');
});

test('accept is blocked while in a different current session', async () => {
  m.current = ride('OTHER');
  await mount();
  expect(button('Accept & Join').props.disabled).toBe(true);
  expect(screen()).toContain('Leave your current session to join this one.');
});

test('accept and decline friend requests use the requester id', async () => {
  await mount();
  await press(button('Accept'));
  expect(m.respondRequest).toHaveBeenCalledWith('me', 'sam-id', true);
  await press(buttons('Decline')[1]);
  expect(m.respondRequest).toHaveBeenCalledWith('me', 'sam-id', false);
});

test('remove friend needs a second tap to confirm', async () => {
  await mount();
  await press(button('Remove'));
  expect(m.remove).not.toHaveBeenCalled();
  await press(button('Confirm remove'));
  expect(m.remove).toHaveBeenCalledWith('me', 'maya-id');
  expect(screen()).toContain('Removed @maya_rides.');
});

test('a failed action shows the error', async () => {
  m.remove.mockRejectedValue(new Error('RLS said no'));
  await mount();
  await press(button('Remove'));
  await press(button('Confirm remove'));
  expect(screen()).toContain('RLS said no');
});

test('empty states', async () => {
  m.invites.mockResolvedValue([]); m.requests.mockResolvedValue([]); m.friends.mockResolvedValue([]);
  await mount();
  expect(screen()).toContain('Nothing waiting on you.');
  expect(screen()).toContain('No friends yet.');
  expect(screen()).not.toContain('SENT · WAITING ON THEM');
});

test('formatLastActive', () => {
  const now = Date.parse('2026-01-01T12:00:00Z');
  expect(formatLastActive(null, now)).toBe('not active yet');
  expect(formatLastActive('2026-01-01T11:58:00Z', now)).toBe('active just now');
  expect(formatLastActive('2026-01-01T10:00:00Z', now)).toBe('last active 2h');
  expect(formatLastActive('2025-12-30T12:00:00Z', now)).toBe('last active 2d');
});

const search = async (q: string) => {
  const input = root.root.findByType(TextInput);
  await act(async () => { input.props.onChangeText(q); });
  await act(async () => { await root.root.findByType(TextInput).props.onSubmitEditing(); });
};
const profile = (id: string, username: string) => ({ user_id: id, username });

test('search shows riders with the right action, excluding me', async () => {
  m.outgoing.mockResolvedValue([sent('olli-id', 'olli')]);
  m.search.mockResolvedValue([
    profile('me', 'myself'),
    profile('maya-id', 'maya_rides'),
    profile('sam-id', 'sam_rides'),
    profile('olli-id', 'olli'),
    profile('newbie-id', 'newbie'),
  ]);
  await mount();
  await search('ri');
  expect(m.search).toHaveBeenCalledWith('ri');
  const s = screen();
  expect(s).not.toContain('@myself');
  expect(s).toContain('Friends');
  expect(button('Accept request')).toBeDefined();
  expect(s).toContain('Requested');
  expect(buttons('+ Add')).toHaveLength(1);
});

test('+ Add sends a friend request and shows it as requested', async () => {
  m.search.mockResolvedValue([profile('newbie-id', 'newbie')]);
  await mount();
  await search('new');
  m.outgoing.mockResolvedValue([sent('newbie-id', 'newbie')]);
  await press(button('+ Add'));
  expect(m.send).toHaveBeenCalledWith('me', 'newbie-id');
  expect(screen()).toContain('Friend request sent to @newbie.');
  expect(screen()).toContain('Requested');
});

test('accepting from search accepts their request instead of sending a new one', async () => {
  m.search.mockResolvedValue([profile('sam-id', 'sam_rides')]);
  await mount();
  await search('sam');
  await press(button('Accept request'));
  expect(m.respondRequest).toHaveBeenCalledWith('me', 'sam-id', true);
  expect(m.send).not.toHaveBeenCalled();
});

test('short queries do not hit the database', async () => {
  await mount();
  await search('a');
  expect(m.search).not.toHaveBeenCalled();
  expect(screen()).toContain('Type at least 2 characters.');
});

test('no matches message', async () => {
  await mount();
  await search('zzz');
  expect(screen()).toContain('No riders match');
});

test('+ Add Friend focuses the username search', async () => {
  const focus = vi.fn();
  await act(async () => { root = create(<CrewScreen />, { createNodeMock: () => ({ focus }) }); });
  await press(button('+ Add Friend'));
  expect(focus).toHaveBeenCalled();
});

test('sent requests show who I asked, that it is waiting, and can be cancelled', async () => {
  m.outgoing.mockResolvedValue([sent('olli-id', 'olli')]);
  await mount();
  expect(screen()).toContain('SENT · WAITING ON THEM · 1');
  expect(screen()).toContain('Friend request — @olli');
  expect(screen()).toContain('Waiting for a reply');
  m.outgoing.mockResolvedValue([]);
  await press(button('Cancel request'));
  expect(m.cancel).toHaveBeenCalledWith('me', 'olli-id');
  expect(screen()).toContain('Cancelled your friend request to @olli.');
  expect(screen()).not.toContain('SENT · WAITING ON THEM');
});

test('cancelling a request they already answered says so', async () => {
  m.outgoing.mockResolvedValue([sent('olli-id', 'olli')]);
  m.cancel.mockResolvedValue(false);
  await mount();
  await press(button('Cancel request'));
  expect(screen()).toContain('@olli already answered your request.');
});

test('a failed cancel shows the error', async () => {
  m.outgoing.mockResolvedValue([sent('olli-id', 'olli')]);
  m.cancel.mockRejectedValue(new Error('cancel blocked'));
  await mount();
  await press(button('Cancel request'));
  expect(screen()).toContain('cancel blocked');
});

test('formatAgo', () => {
  const now = Date.parse('2026-01-01T12:00:00Z');
  expect(formatAgo('2026-01-01T12:00:00Z', now)).toBe('sent just now');
  expect(formatAgo('2026-01-01T11:45:00Z', now)).toBe('sent 15m ago');
  expect(formatAgo('2026-01-01T09:00:00Z', now)).toBe('sent 3h ago');
  expect(formatAgo('', now)).toBe('sent recently');
});
