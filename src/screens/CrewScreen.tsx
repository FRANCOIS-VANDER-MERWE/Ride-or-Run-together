/**
 * CREW: everything friends-related, backed by live Supabase data.
 *
 * - Inbox, session invites: who invited you, to which ride, with
 *   Accept & Join / Decline. Accepting joins that ride (the
 *   respond_to_session_invite RPC adds the participant row), so it is
 *   blocked while you are already in a different current session.
 * - Inbox, friend requests: who wants to be your friend, with
 *   Accept / Decline. Accepting only adds a friend.
 * - Friends: the people themselves, with Remove (tap twice to confirm;
 *   Alert.alert is a no-op on react-native-web, so the confirm is inline).
 * - Sent requests: friend requests I sent that are still waiting on a
 *   reply, with Cancel request. (A declined request is deleted and an
 *   accepted one moves to Friends, so pending is the only status here.)
 * - Search by username / + Add Friend: find riders and send a friend
 *   request. Results show whether you are already friends, already
 *   asked, or they asked you (then Accept, never a second request).
 *
 * The tab stays mounted once visited, so the lists also refresh on
 * realtime changes to session_invites / friendships, when the app
 * returns to the foreground, and from the Refresh button.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useAuth } from '../auth/AuthProvider';
import { useActiveSession } from '../session/ActiveSessionContext';
import {
  MEMBERSHIP_CONFLICT_MESSAGE,
  fetchMyInvites,
  fetchSession,
  respondToInvite,
} from '../services/sessionsService';
import {
  fetchFriends,
  fetchIncomingRequests,
  cancelFriendRequest,
  fetchOutgoingRequests,
  removeFriend,
  respondToFriendRequest,
  sendFriendRequest,
  type FriendWithProfile,
} from '../services/friendsService';
import { fetchProfile, searchProfilesByUsername } from '../services/profilesService';
import { fetchRoute } from '../services/rideDataService';
import { supabase, unsubscribeChannel } from '../services/supabaseClient';
import type {
  ProfileRow,
  RideSessionRow,
  RouteRow,
  SessionInviteRow,
} from '../services/database.types';

const ACCENT = '#34D399';
const MUTED = '#8A93A6';
const MIN_SEARCH = 2;

export interface InviteDetail {
  invite: SessionInviteRow;
  session: RideSessionRow | null;
  inviter: ProfileRow | null;
  host: ProfileRow | null;
  route: RouteRow | null;
}

/** Lookups for one invite card. Each is best effort: a failed lookup shows less detail, not an error. */
async function loadInviteDetail(invite: SessionInviteRow): Promise<InviteDetail> {
  const safe = <T,>(p: Promise<T>) => p.catch(() => null);
  const [session, inviter] = await Promise.all([
    safe(fetchSession(invite.session_id)),
    safe(fetchProfile(invite.invited_by)),
  ]);
  const [host, route] = await Promise.all([
    session && session.host_id !== invite.invited_by
      ? safe(fetchProfile(session.host_id))
      : Promise.resolve(inviter),
    session?.route_id ? safe(fetchRoute(session.route_id)) : Promise.resolve(null),
  ]);
  return { invite, session, inviter, host, route };
}

export function formatWhen(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const day = d.toLocaleDateString(undefined, { weekday: 'short' });
  const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false });
  return `${day} ${time}`;
}

/** "sent just now" / "sent 5m ago" / "sent 2h ago" / "sent 3d ago". */
export function formatAgo(iso: string | null, now = Date.now()): string {
  const mins = iso ? Math.floor((now - Date.parse(iso)) / 60000) : NaN;
  if (!Number.isFinite(mins)) return 'sent recently';
  if (mins < 1) return 'sent just now';
  if (mins < 60) return `sent ${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `sent ${hours}h ago`;
  return `sent ${Math.floor(hours / 24)}d ago`;
}

export function formatLastActive(iso: string | null, now = Date.now()): string {
  if (!iso) return 'not active yet';
  const mins = Math.floor((now - Date.parse(iso)) / 60000);
  if (!Number.isFinite(mins)) return 'not active yet';
  if (mins < 5) return 'active just now';
  if (mins < 60) return `last active ${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `last active ${hours}h`;
  return `last active ${Math.floor(hours / 24)}d`;
}

const ENDED = new Set(['completed', 'cancelled']);

export default function CrewScreen() {
  const auth = useAuth();
  const { activeSession, refreshActiveSession, membershipLoading, membershipError } =
    useActiveSession();
  const myId = auth.user?.id ?? null;

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [invites, setInvites] = useState<InviteDetail[]>([]);
  const [requests, setRequests] = useState<FriendWithProfile[]>([]);
  const [friends, setFriends] = useState<FriendWithProfile[]>([]);
  // Key of the row whose action is in flight; one action at a time.
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const busyRef = useRef(false);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  // Friend requests I sent that are still waiting on a reply.
  const [outgoing, setOutgoing] = useState<FriendWithProfile[]>([]);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ProfileRow[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const searchGeneration = useRef(0);
  const searchInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);

  // Results from a previous account (sign-out / switch) must never land.
  const myIdRef = useRef(myId);
  myIdRef.current = myId;
  const loadGeneration = useRef(0);

  const refresh = useCallback(async () => {
    if (!myId || !auth.configured) return;
    const generation = ++loadGeneration.current;
    const valid = () => myIdRef.current === myId && loadGeneration.current === generation;
    try {
      const [inv, req, fr, out] = await Promise.all([
        fetchMyInvites(myId),
        fetchIncomingRequests(myId),
        fetchFriends(myId),
        fetchOutgoingRequests(myId),
      ]);
      const details = await Promise.all(inv.map(loadInviteDetail));
      if (!valid()) return;
      setInvites(details);
      setRequests(req);
      setFriends(fr);
      setOutgoing(out);
      setLoadError(null);
    } catch (err) {
      if (valid()) setLoadError(err instanceof Error ? err.message : 'Could not load your crew.');
    } finally {
      if (valid()) setLoading(false);
    }
  }, [myId, auth.configured]);

  // Account change: drop the old account's lists, then load.
  useEffect(() => {
    setInvites([]);
    setRequests([]);
    setFriends([]);
    setLoadError(null);
    setError(null);
    setInfo(null);
    setConfirmRemoveId(null);
    setBusyKey(null);
    setOutgoing([]);
    ++searchGeneration.current;
    setQuery('');
    setResults([]);
    setSearching(false);
    setSearchError(null);
    setLoading(!!myId);
    void refresh();
  }, [refresh, myId]);

  // Live updates: invites addressed to me, and friendships on either side of the pair.
  useEffect(() => {
    if (!myId || !supabase) return;
    const onChange = () => void refresh();
    const channel = supabase
      .channel(`crew:${myId}:${Math.random().toString(36).slice(2, 8)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'session_invites', filter: `invitee_id=eq.${myId}` }, onChange)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'friendships', filter: `user_a_id=eq.${myId}` }, onChange)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'friendships', filter: `user_b_id=eq.${myId}` }, onChange)
      .subscribe();
    const appState = AppState.addEventListener('change', (next) => {
      if (next === 'active') void refresh();
    });
    return () => {
      appState.remove();
      void unsubscribeChannel(channel);
    };
  }, [myId, refresh]);

  const run = async (key: string, fn: () => Promise<void>, done: string | (() => string)) => {
    if (busyRef.current || !myId) return;
    busyRef.current = true;
    const owner = myId;
    setBusyKey(key);
    setError(null);
    setInfo(null);
    try {
      await fn();
      if (myIdRef.current !== owner) return;
      setInfo(typeof done === 'function' ? done() : done);
    } catch (err) {
      if (myIdRef.current === owner) {
        setError(err instanceof Error ? err.message : 'Something went wrong.');
      }
    } finally {
      busyRef.current = false;
      if (myIdRef.current === owner) {
        setBusyKey(null);
        await refresh();
      }
    }
  };

  const acceptInvite = (d: InviteDetail) =>
    run(
      `invite:${d.invite.invite_id}`,
      async () => {
        if (activeSession && activeSession.session_id !== d.invite.session_id) {
          throw new Error(MEMBERSHIP_CONFLICT_MESSAGE);
        }
        await respondToInvite(d.invite, 'accepted');
        await refreshActiveSession();
      },
      `You joined ${d.session?.title ?? 'the ride'}. It is now your current session.`
    );

  const declineInvite = (d: InviteDetail) =>
    run(
      `invite:${d.invite.invite_id}`,
      () => respondToInvite(d.invite, 'declined'),
      'Invite declined.'
    );

  const answerRequest = (r: FriendWithProfile, accept: boolean) => {
    const otherId = r.friendship.requested_by;
    const name = r.friend?.username ? `@${r.friend.username}` : 'them';
    return run(
      `request:${otherId}`,
      () => respondToFriendRequest(myId!, otherId, accept),
      accept ? `You and ${name} are now friends.` : 'Request declined.'
    );
  };

  const handleRemove = (f: FriendWithProfile, friendId: string) => {
    if (confirmRemoveId !== friendId) {
      setConfirmRemoveId(friendId);
      return;
    }
    setConfirmRemoveId(null);
    void run(
      `friend:${friendId}`,
      () => removeFriend(myId!, friendId),
      `Removed @${f.friend?.username ?? 'friend'}.`
    );
  };

  const runSearch = useCallback(
    async (text: string) => {
      const q = text.trim();
      const generation = ++searchGeneration.current;
      if (!myId || q.length < MIN_SEARCH) {
        setResults([]);
        setSearching(false);
        setSearchError(null);
        return;
      }
      const valid = () => myIdRef.current === myId && searchGeneration.current === generation;
      setSearching(true);
      setSearchError(null);
      try {
        const rows = await searchProfilesByUsername(q);
        if (valid()) setResults(rows.filter((p) => p.user_id !== myId));
      } catch (err) {
        if (valid()) setSearchError(err instanceof Error ? err.message : 'Search failed.');
      } finally {
        if (valid()) setSearching(false);
      }
    },
    [myId]
  );

  // Search as you type, debounced so each keystroke is not a query.
  useEffect(() => {
    const timer = setTimeout(() => void runSearch(query), 300);
    return () => clearTimeout(timer);
  }, [query, runSearch]);

  const sendRequest = (p: ProfileRow) =>
    run(
      `add:${p.user_id}`,
      async () => {
        await sendFriendRequest(myId!, p.user_id);
      },
      `Friend request sent to @${p.username}.`
    );

  const cancelRequest = (o: FriendWithProfile, otherId: string) => {
    const name = o.friend?.username ? `@${o.friend.username}` : 'them';
    let cancelled = true;
    return run(
      `sent:${otherId}`,
      async () => {
        cancelled = await cancelFriendRequest(myId!, otherId);
      },
      // Read after fn() ran, so the message reflects what actually happened.
      () =>
        cancelled
          ? `Cancelled your friend request to ${name}.`
          : `${name} already answered your request.`
    );
  };

  if (!auth.configured) {
    return (
      <View className="flex-1 bg-ink px-5 py-6">
        <Text className="font-mono text-[11px] tracking-[2px] text-muted">CREW</Text>
        <Text className="mt-3 text-[15px] text-fog">
          The backend is not configured, so friends and invites are unavailable.
        </Text>
      </View>
    );
  }

  const inboxCount = invites.length + requests.length;
  const anyBusy = busyKey !== null;
  const blockedByMembership = membershipLoading || !!membershipError;
  const otherOf = (f: FriendWithProfile) =>
    f.friendship.user_a_id === myId ? f.friendship.user_b_id : f.friendship.user_a_id;
  const outgoingIds = new Set(outgoing.map(otherOf));
  const friendIds = new Set(
    friends.map((f) => (f.friendship.user_a_id === myId ? f.friendship.user_b_id : f.friendship.user_a_id))
  );

  return (
    <ScrollView className="flex-1 bg-ink" contentContainerClassName="gap-4 px-4 py-4">
      <View className="h-8 flex-row items-center justify-between">
        <Text className="font-mono text-[16px] tracking-[2px] text-muted">CREW · FRIENDS & INBOX</Text>
        <Pressable
          className="rounded-full border border-line px-3 py-1.5"
          disabled={anyBusy}
          onPress={() => void refresh()}
          accessibilityLabel="Refresh crew"
        >
          <Text className="text-[12px] font-bold text-accent">Refresh</Text>
        </Pressable>
      </View>

      {loadError && <Text className="text-[13px] text-danger">{loadError}</Text>}
      {error && <Text className="text-[13px] text-danger">{error}</Text>}
      {info && <Text className="text-[13px] text-accent">{info}</Text>}

      {loading ? (
        <ActivityIndicator color={ACCENT} />
      ) : (
        <>
          {/* INBOX: session invites + friend requests */}
          <View className="rounded-2xl border border-line bg-panel p-5">
            <Text className="font-mono text-[12px] tracking-[2px] text-volt">
              INBOX · NEEDS A REPLY · {inboxCount}
            </Text>
            {inboxCount === 0 && (
              <Text className="mt-3 text-[14px] text-muted">Nothing waiting on you.</Text>
            )}

            {invites.map((d, i) => {
              const key = `invite:${d.invite.invite_id}`;
              const ended = d.session ? ENDED.has(d.session.status) : false;
              const conflict =
                !!activeSession && activeSession.session_id !== d.invite.session_id;
              const when = formatWhen(d.session?.scheduled_start ?? null);
              const meta = [
                when,
                d.host ? `host @${d.host.username}` : null,
                d.route ? `${(d.route.distance_m / 1000).toFixed(1)} km` : null,
              ].filter(Boolean);
              return (
                <View key={key} className={i > 0 ? 'mt-4 border-t border-line pt-4' : 'mt-3'}>
                  <Text className="text-[16px] font-bold text-fog">
                    Session invite — {d.session?.title ?? 'a ride'}
                  </Text>
                  <Text className="mt-0.5 text-[13px] text-muted">
                    From @{d.inviter?.username ?? 'someone'}
                    {meta.length > 0 ? ` · ${meta.join(' · ')}` : ''}
                  </Text>
                  {ended && (
                    <Text className="mt-1 text-[12px] text-muted">This ride has already ended.</Text>
                  )}
                  {!ended && conflict && (
                    <Text className="mt-1 text-[12px] text-muted">
                      Leave your current session to join this one.
                    </Text>
                  )}
                  <View className="mt-2 flex-row items-center gap-4">
                    {!ended && (
                      <Pressable
                        disabled={anyBusy || conflict || blockedByMembership}
                        onPress={() => void acceptInvite(d)}
                        className={anyBusy || conflict || blockedByMembership ? 'opacity-40' : ''}
                      >
                        <Text className="text-[15px] font-bold text-accent">
                          {busyKey === key ? 'Joining…' : 'Accept & Join'}
                        </Text>
                      </Pressable>
                    )}
                    <Pressable
                      disabled={anyBusy}
                      onPress={() => void declineInvite(d)}
                      className={anyBusy ? 'opacity-40' : ''}
                    >
                      <Text className="text-[15px] font-bold text-danger">Decline</Text>
                    </Pressable>
                  </View>
                </View>
              );
            })}

            {requests.map((r, i) => {
              const otherId = r.friendship.requested_by;
              const key = `request:${otherId}`;
              return (
                <View
                  key={key}
                  className={invites.length + i > 0 ? 'mt-4 border-t border-line pt-4' : 'mt-3'}
                >
                  <Text className="text-[16px] font-bold text-fog">
                    Friend request — @{r.friend?.username ?? 'unknown rider'}
                  </Text>
                  <Text className="mt-0.5 text-[13px] text-muted">Wants to be your friend</Text>
                  <View className="mt-2 flex-row items-center gap-4">
                    <Pressable
                      disabled={anyBusy}
                      onPress={() => void answerRequest(r, true)}
                      className={anyBusy ? 'opacity-40' : ''}
                    >
                      <Text className="text-[15px] font-bold text-accent">
                        {busyKey === key ? 'Saving…' : 'Accept'}
                      </Text>
                    </Pressable>
                    <Pressable
                      disabled={anyBusy}
                      onPress={() => void answerRequest(r, false)}
                      className={anyBusy ? 'opacity-40' : ''}
                    >
                      <Text className="text-[15px] font-bold text-danger">Decline</Text>
                    </Pressable>
                  </View>
                </View>
              );
            })}

            {invites.length > 0 && requests.length > 0 && (
              <Text className="mt-4 text-[13px] leading-5 text-muted">
                Two kinds of yes: accepting an invite joins that ride (one current
                session at a time). Accepting a request just adds a friend.
              </Text>
            )}
          </View>

          {/* SENT: my friend requests still waiting on a reply. Only shown when there are some. */}
          {outgoing.length > 0 && (
            <View className="rounded-2xl border border-line bg-panel p-5">
              <Text className="font-mono text-[11px] tracking-[2px] text-muted">
                SENT · WAITING ON THEM · {outgoing.length}
              </Text>
              {outgoing.map((o, i) => {
                const otherId = otherOf(o);
                const key = `sent:${otherId}`;
                return (
                  <View key={key} className={i > 0 ? 'mt-4 border-t border-line pt-4' : 'mt-3'}>
                    <Text className="text-[16px] font-bold text-fog">
                      Friend request — @{o.friend?.username ?? 'unknown rider'}
                    </Text>
                    <Text className="mt-0.5 text-[13px] text-muted">
                      Waiting for a reply · {formatAgo(o.friendship.created_at)}
                    </Text>
                    <View className="mt-2 flex-row items-center gap-4">
                      <Pressable
                        disabled={anyBusy}
                        onPress={() => void cancelRequest(o, otherId)}
                        className={anyBusy ? 'opacity-40' : ''}
                      >
                        <Text className="text-[15px] font-bold text-danger">
                          {busyKey === key ? 'Cancelling…' : 'Cancel request'}
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                );
              })}
            </View>
          )}

          {/* SEARCH BY USERNAME */}
          <View className="gap-2">
            <TextInput
              ref={searchInputRef}
              className="rounded-xl border border-line bg-panel px-4 py-3 text-[15px] text-fog"
              value={query}
              onChangeText={setQuery}
              onSubmitEditing={() => void runSearch(query)}
              placeholder="⌕  Search by username…"
              placeholderTextColor={MUTED}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              accessibilityLabel="Search by username"
            />
            {query.trim().length > 0 && query.trim().length < MIN_SEARCH && (
              <Text className="px-1 text-[12px] text-muted">Type at least {MIN_SEARCH} characters.</Text>
            )}
            {searching && <Text className="px-1 text-[12px] text-muted">Searching…</Text>}
            {searchError && <Text className="px-1 text-[13px] text-danger">{searchError}</Text>}
            {!searching && !searchError && query.trim().length >= MIN_SEARCH && results.length === 0 && (
              <Text className="px-1 text-[13px] text-muted">No riders match “{query.trim()}”.</Text>
            )}
            {results.length > 0 && (
              <View className="rounded-2xl border border-line bg-panel px-5 py-2">
                {results.map((p, i) => {
                  const isFriend = friendIds.has(p.user_id);
                  const incoming = requests.find((r) => r.friendship.requested_by === p.user_id);
                  const outgoing = outgoingIds.has(p.user_id);
                  const key = `add:${p.user_id}`;
                  return (
                    <View
                      key={p.user_id}
                      className={`flex-row items-center justify-between gap-3 py-2.5 ${i > 0 ? 'border-t border-line' : ''}`}
                    >
                      <Text className="shrink text-[15px] font-bold text-fog">@{p.username}</Text>
                      {isFriend ? (
                        <Text className="text-[13px] font-bold text-muted">Friends</Text>
                      ) : incoming ? (
                        <Pressable
                          disabled={anyBusy}
                          onPress={() => void answerRequest(incoming, true)}
                          className={`rounded-full border border-line px-3 py-1.5 ${anyBusy ? 'opacity-40' : ''}`}
                        >
                          <Text className="text-[13px] font-bold text-accent">Accept request</Text>
                        </Pressable>
                      ) : outgoing ? (
                        <Text className="text-[13px] font-bold text-muted">Requested</Text>
                      ) : (
                        <Pressable
                          disabled={anyBusy}
                          onPress={() => void sendRequest(p)}
                          className={`rounded-full border border-line px-3 py-1.5 ${anyBusy ? 'opacity-40' : ''}`}
                        >
                          <Text className="text-[13px] font-bold text-accent">
                            {busyKey === key ? 'Sending…' : '+ Add'}
                          </Text>
                        </Pressable>
                      )}
                    </View>
                  );
                })}
              </View>
            )}
          </View>

          {/* FRIENDS */}
          <View className="rounded-2xl border border-line bg-panel p-5">
            <Text className="font-mono text-[11px] tracking-[2px] text-accent">
              FRIENDS · {friends.length}
            </Text>
            {friends.length === 0 && (
              <Text className="mt-3 text-[14px] text-muted">No friends yet.</Text>
            )}
            {friends.map((f) => {
              const friendId =
                f.friendship.user_a_id === myId ? f.friendship.user_b_id : f.friendship.user_a_id;
              const key = `friend:${friendId}`;
              const lastActive = formatLastActive(f.friend?.last_active_at ?? null);
              const recent = lastActive === 'active just now';
              const confirming = confirmRemoveId === friendId;
              return (
                <View key={key} className="mt-3 flex-row items-center gap-3">
                  <View className={`h-2.5 w-2.5 rounded-full ${recent ? 'bg-accent' : 'bg-muted'}`} />
                  <View className="shrink grow">
                    <Text className="text-[16px] font-bold text-fog">
                      @{f.friend?.username ?? 'unknown rider'}
                    </Text>
                    <Text className="text-[12px] text-muted">{lastActive}</Text>
                  </View>
                  {confirming && (
                    <Pressable onPress={() => setConfirmRemoveId(null)}>
                      <Text className="text-[13px] font-bold text-muted">Cancel</Text>
                    </Pressable>
                  )}
                  <Pressable
                    disabled={anyBusy}
                    onPress={() => handleRemove(f, friendId)}
                    className={`rounded-full border px-3 py-1.5 ${confirming ? 'border-danger' : 'border-line'} ${anyBusy ? 'opacity-40' : ''}`}
                  >
                    <Text className="text-[13px] font-bold text-danger">
                      {busyKey === key ? 'Removing…' : confirming ? 'Confirm remove' : 'Remove'}
                    </Text>
                  </Pressable>
                </View>
              );
            })}
          </View>

          {/* + ADD FRIEND: jumps to the username search */}
          <Pressable
            className="items-center rounded-xl border border-line py-3.5"
            onPress={() => searchInputRef.current?.focus()}
          >
            <Text className="text-[16px] font-semibold text-fog">+ Add Friend</Text>
          </Pressable>
        </>
      )}
    </ScrollView>
  );
}
