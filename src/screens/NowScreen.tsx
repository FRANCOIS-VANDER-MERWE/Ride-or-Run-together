/**
 * NOW: one screen, five states, derived from live data only:
 *
 * - Ride Mode: a current session that is active or paused. The ride
 *   screen itself is ComplicationsView; NOW adds the session-wide
 *   controls the spec asks for (pause or resume for everyone, end
 *   for the host, leave for guests).
 * - Lobby: a current session that has not started. Title, route
 *   preview, meetup, the pack list, the shared queue state, and the
 *   host's Start button (guests see a waiting note instead).
 * - Recap: the last session ended. Personal stats are computed from
 *   the rider's own recorded location pings, which the ride screen
 *   already saves; ride_metrics is not written yet, so pings are the
 *   honest source.
 * - Invite Pending: no current session, but pending invites. Up to
 *   two invite cards, then the No Session content with the invited
 *   sessions left out of Discover.
 * - No Session: lifetime totals, Discover, and the way into PLAN.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useAuth } from '../auth/AuthProvider';
import { useActiveSession } from '../session/ActiveSessionContext';
import type { ShellTab } from '../App';
import ComplicationsView from '../components/ComplicationsView';
import RoutePreview from '../components/RoutePreview';
import { requestPlanIntent } from '../session/planIntent';
import {
  fetchMyInvites,
  fetchDiscoverableSessions,
  fetchParticipants,
  fetchSession,
  joinSession,
  respondToInvite,
  sendInvite,
  setMyParticipantStatus,
  setSessionStatus,
} from '../services/sessionsService';
import { fetchMyStats, fetchProfile } from '../services/profilesService';
import {
  fetchRoute,
  fetchSessionTrack,
  normalizePoint,
  summarizeTrack,
  type TrackPoint,
  type TrackSummary,
} from '../services/rideDataService';
import {
  fetchPlaybackState,
  fetchSessionQueue,
} from '../services/musicDataService';
import { fetchFriends, type FriendWithProfile } from '../services/friendsService';
import {
  isSupabaseConfigured,
  subscribeToTableChanges,
  supabase,
} from '../services/supabaseClient';
import type {
  RideSessionRow,
  RouteRow,
  SessionInviteRow,
  SessionParticipantRow,
  UserStatsRow,
} from '../services/database.types';
import type { LatLng } from '../components/rideMapGeometry';

type NowState = 'No Session' | 'Invite Pending' | 'Lobby' | 'Ride Mode' | 'Recap';

const LIME = '#D4FF00';

function formatMi(m: number): string {
  return (m / 1609.34).toFixed(1);
}

function formatDuration(totalS: number): string {
  const mins = Math.round(totalS / 60);
  if (mins < 60) return `${mins} min`;
  return `${Math.floor(mins / 60)} hr ${mins % 60} min`;
}

function formatMoving(totalS: number): string {
  const mins = Math.floor(totalS / 60);
  return `${Math.floor(mins / 60)}:${String(mins % 60).padStart(2, '0')}`;
}

function formatClock(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  });
}

function formatDay(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return 'Today';
  return d.toLocaleDateString(undefined, { weekday: 'short' });
}

function startLine(session: RideSessionRow): string {
  if (!session.scheduled_start) return 'starts when the host starts it';
  const t = new Date(session.scheduled_start);
  const mins = Math.round((t.getTime() - Date.now()) / 60000);
  const when = `${t.toLocaleDateString(undefined, { weekday: 'short' })} ${formatClock(session.scheduled_start)}`;
  if (mins > 60)
    return `starts in ${Math.floor(mins / 60)} hr ${mins % 60} min · ${when}`;
  if (mins > 0) return `starts in ${mins} min · ${when}`;
  return `start time was ${when}`;
}

function routeLatLngs(route: RouteRow): LatLng[] {
  return (route.path?.coordinates ?? []).map(([lng, lat]) => ({ lat, lng }));
}

function routeMeta(route: RouteRow): string {
  const parts = [`${formatMi(route.distance_m)} mi`];
  if (route.is_loop) parts.push('loop');
  if (route.est_duration_s) parts.push(`~${formatDuration(route.est_duration_s)}`);
  return parts.join(' · ');
}

function meetupPoint(session: RideSessionRow): LatLng | null {
  if (!session.meetup_location) return null;
  try {
    const p = normalizePoint(session.meetup_location);
    return { lat: p.coordinates[1], lng: p.coordinates[0] };
  } catch {
    return null;
  }
}

async function reverseGeocode(pt: LatLng): Promise<string | null> {
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=json&lat=${pt.lat}&lon=${pt.lng}`
    );
    const json = (await res.json()) as { display_name?: string };
    if (!json.display_name) return null;
    return json.display_name.split(',').slice(0, 2).join(',').trim();
  } catch {
    return null;
  }
}

function Kicker({ children }: { children: string }) {
  return (
    <Text className="font-mono text-[11px] tracking-[2px] text-muted">
      {children}
    </Text>
  );
}

function LimeButton({
  label,
  onPress,
  disabled,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      className={`items-center rounded-full py-3.5 ${disabled ? 'opacity-50' : ''}`}
      style={{ backgroundColor: LIME }}
      onPress={onPress}
      disabled={disabled}
    >
      <Text className="text-[15px] font-bold text-ink">{label}</Text>
    </Pressable>
  );
}

function GhostButton({
  label,
  onPress,
  disabled,
  danger,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <Pressable
      className={`items-center rounded-full border border-line bg-panel2 py-3.5 ${disabled ? 'opacity-50' : ''}`}
      onPress={onPress}
      disabled={disabled}
    >
      <Text
        className={`text-[15px] font-bold ${danger ? 'text-danger' : 'text-fog'}`}
      >
        {label}
      </Text>
    </Pressable>
  );
}

function Badge({ label, tone }: { label: string; tone: 'amber' | 'accent' }) {
  return (
    <View
      className={`rounded-full border px-3 py-1 ${tone === 'amber' ? 'border-warn' : 'border-accent'}`}
    >
      <Text
        className={`font-mono text-[11px] font-bold tracking-[1px] ${tone === 'amber' ? 'text-warn' : 'text-accent'}`}
      >
        {label}
      </Text>
    </View>
  );
}

interface InviteDetail {
  invite: SessionInviteRow;
  session: RideSessionRow | null;
  inviterName: string;
  route: RouteRow | null;
  meetLabel: string | null;
}

export default function NowScreen({
  onNavigate,
}: {
  onNavigate: (tab: ShellTab) => void;
}) {
  const { user } = useAuth();
  const myId = user?.id ?? null;
  const { activeSession, refreshActiveSession, membershipLoading, membershipError } =
    useActiveSession();

  const [lastSeen, setLastSeen] = useState<{ sessionId: string; userId: string } | null>(null);
  const [recapSession, setRecapSession] = useState<RideSessionRow | null>(null);
  const [invites, setInvites] = useState<InviteDetail[]>([]);
  const [expandedInvite, setExpandedInvite] = useState<string | null>(null);
  const [inviteBusy, setInviteBusy] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);

  const [stats, setStats] = useState<UserStatsRow | null>(null);
  const [discover, setDiscover] = useState<RideSessionRow[]>([]);
  const [discoverHosts, setDiscoverHosts] = useState<Map<string, string>>(new Map());
  const [expandedSession, setExpandedSession] = useState<string | null>(null);
  const [joinBusy, setJoinBusy] = useState<string | null>(null);
  const [joinError, setJoinError] = useState<string | null>(null);

  const [actionError, setActionError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  // Remember the session (and account) we were last in, so the
  // just-ended case can be derived once membership drops.
  useEffect(() => {
    if (activeSession && myId) {
      setLastSeen({ sessionId: activeSession.session_id, userId: myId });
      setRecapSession(null);
    }
  }, [activeSession, myId]);

  // Membership dropped after being in a session: fetch that session.
  // Ended means Recap; still open means the user left, so No Session.
  useEffect(() => {
    if (activeSession || !lastSeen || lastSeen.userId !== myId || !isSupabaseConfigured)
      return;
    let cancelled = false;
    void fetchSession(lastSeen.sessionId)
      .then((session) => {
        if (
          !cancelled &&
          session &&
          (session.status === 'completed' || session.status === 'cancelled')
        ) {
          setRecapSession(session);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeSession, lastSeen, myId]);

  // Pending invites with the detail the cards need, only when there
  // is no current session.
  useEffect(() => {
    if (activeSession || !myId || !isSupabaseConfigured) {
      setInvites([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const rows = await fetchMyInvites(myId);
        const details = await Promise.all(
          rows.map(async (invite): Promise<InviteDetail> => {
            const [session, inviter] = await Promise.all([
              fetchSession(invite.session_id).catch(() => null),
              fetchProfile(invite.invited_by).catch(() => null),
            ]);
            let route: RouteRow | null = null;
            let meetLabel: string | null = null;
            if (session?.route_id) {
              route = await fetchRoute(session.route_id).catch(() => null);
            }
            const mp = session ? meetupPoint(session) : null;
            if (mp) meetLabel = await reverseGeocode(mp);
            return {
              invite,
              session,
              inviterName: inviter?.username ?? 'someone',
              route,
              meetLabel,
            };
          })
        );
        if (!cancelled) {
          setInvites(details);
          setExpandedInvite((prev) => prev ?? details[0]?.invite.invite_id ?? null);
        }
      } catch {
        if (!cancelled) setInvites([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeSession, myId]);

  // Lifetime totals and discoverable sessions for the two
  // no-current-session states.
  useEffect(() => {
    if (activeSession || !myId || !isSupabaseConfigured) return;
    let cancelled = false;
    void fetchMyStats(myId)
      .then((s) => {
        if (!cancelled) setStats(s);
      })
      .catch(() => {});
    void (async () => {
      try {
        const sessions = await fetchDiscoverableSessions();
        if (cancelled) return;
        setDiscover(sessions.filter((s) => s.host_id !== myId));
        const hosts = new Map<string, string>();
        await Promise.all(
          sessions.map(async (s) => {
            const p = await fetchProfile(s.host_id).catch(() => null);
            if (p) hosts.set(s.session_id, p.username);
          })
        );
        if (!cancelled) setDiscoverHosts(hosts);
      } catch {
        if (!cancelled) setDiscover([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeSession, myId]);

  let state: NowState = 'No Session';
  const recap = activeSession && (activeSession.status === 'completed' || activeSession.status === 'cancelled')
    ? activeSession
    : recapSession;
  if (activeSession) {
    if (activeSession.status === 'active' || activeSession.status === 'paused')
      state = 'Ride Mode';
    else if (activeSession.status === 'completed' || activeSession.status === 'cancelled')
      state = 'Recap';
    else state = 'Lobby';
  } else if (recapSession) {
    state = 'Recap';
  } else if (invites.length > 0) {
    state = 'Invite Pending';
  }

  const runAction = async (fn: () => Promise<void>) => {
    if (actionBusy) return;
    setActionBusy(true);
    setActionError(null);
    try {
      await fn();
      await refreshActiveSession();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'That did not work.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleInvite = async (d: InviteDetail, accept: boolean) => {
    if (inviteBusy) return;
    setInviteBusy(d.invite.invite_id);
    setInviteError(null);
    try {
      await respondToInvite(d.invite, accept ? 'accepted' : 'declined');
      if (accept) {
        await refreshActiveSession();
      } else {
        setInvites((prev) => prev.filter((x) => x.invite.invite_id !== d.invite.invite_id));
      }
    } catch (err) {
      setInviteError(err instanceof Error ? err.message : 'Could not answer that invite.');
    } finally {
      setInviteBusy(null);
    }
  };

  const handleJoin = async (session: RideSessionRow) => {
    if (!myId || joinBusy) return;
    setJoinBusy(session.session_id);
    setJoinError(null);
    try {
      await joinSession(session.session_id, myId);
      await refreshActiveSession();
    } catch (err) {
      setJoinError(err instanceof Error ? err.message : 'Could not join that session.');
    } finally {
      setJoinBusy(null);
    }
  };

  // ---- Lobby data -------------------------------------------------
  const [lobbyData, setLobbyData] = useState<{
    participants: SessionParticipantRow[];
    names: Map<string, string>;
    route: RouteRow | null;
    meetLabel: string | null;
  } | null>(null);
  const [lobbyMusic, setLobbyMusic] = useState<{
    queuedCount: number;
    djName: string | null;
  } | null>(null);
  const [musicTick, setMusicTick] = useState(0);
  const [lobbyError, setLobbyError] = useState<string | null>(null);
  const [lobbyTick, setLobbyTick] = useState(0);
  const [showInvitePanel, setShowInvitePanel] = useState(false);
  const [lobbyFriends, setLobbyFriends] = useState<FriendWithProfile[]>([]);
  const [sentInvites, setSentInvites] = useState<ReadonlySet<string>>(new Set());
  const [inviteSendError, setInviteSendError] = useState<string | null>(null);
  const lobbyId = state === 'Lobby' && activeSession ? activeSession.session_id : null;

  useEffect(() => {
    if (!lobbyId) return;
    setLobbyData(null);
    let cancelled = false;
    void (async () => {
      try {
        const session = activeSession!;
        const [participants, route] = await Promise.all([
          fetchParticipants(lobbyId),
          session.route_id
            ? fetchRoute(session.route_id).catch(() => null)
            : Promise.resolve(null),
        ]);
        const names = new Map<string, string>();
        await Promise.all(
          participants.map(async (p) => {
            const prof = await fetchProfile(p.user_id).catch(() => null);
            if (prof) names.set(p.user_id, prof.username);
          })
        );
        const mp = meetupPoint(session);
        const meetLabel = mp ? await reverseGeocode(mp) : null;
        if (!cancelled) {
          setLobbyData({
            participants,
            names,
            route,
            meetLabel,
          });
          setLobbyError(null);
        }
      } catch (err) {
        if (!cancelled)
          setLobbyError(
            err instanceof Error ? err.message : 'Could not load the lobby.'
          );
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lobbyId, lobbyTick]);

  // The lobby music line is its own slice with its own reloads, and
  // it subscribes to the shared queue and playback tables: when the
  // DJ queues or plays something from the Music tab, this line moves
  // on its own instead of waiting for a manual refresh.
  useEffect(() => {
    if (!lobbyId) return;
    let cancelled = false;
    void (async () => {
      try {
        const [playback, queue] = await Promise.all([
          fetchPlaybackState(lobbyId).catch(() => null),
          fetchSessionQueue(lobbyId).catch(() => []),
        ]);
        let djName: string | null = null;
        if (playback?.dj_user_id) {
          const dj = await fetchProfile(playback.dj_user_id).catch(() => null);
          djName = dj?.username ?? null;
        }
        if (!cancelled) {
          setLobbyMusic({
            queuedCount: queue.filter(
              (q) => q.status === 'queued' || q.status === 'playing'
            ).length,
            djName,
          });
        }
      } catch {
        // The line just stays as it was; the rest of the lobby loads.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [lobbyId, musicTick]);

  useEffect(() => {
    if (!lobbyId) return;
    const bump = () => setMusicTick((t) => t + 1);
    const queueCh = subscribeToTableChanges('session_queue', {
      sessionId: lobbyId,
      onChange: bump,
    });
    const playbackCh = subscribeToTableChanges('session_playback_state', {
      sessionId: lobbyId,
      onChange: bump,
    });
    return () => {
      if (queueCh && supabase) void supabase.removeChannel(queueCh);
      if (playbackCh && supabase) void supabase.removeChannel(playbackCh);
    };
  }, [lobbyId]);

  useEffect(() => {
    if (!showInvitePanel || !myId) return;
    let cancelled = false;
    void fetchFriends(myId)
      .then((f) => {
        if (!cancelled) setLobbyFriends(f);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [showInvitePanel, myId]);

  // ---- Recap data -------------------------------------------------
  const recapId = recap?.session_id ?? null;
  const [recapData, setRecapData] = useState<{
    route: RouteRow | null;
    points: TrackPoint[];
    summary: TrackSummary | null;
    participants: SessionParticipantRow[];
    names: Map<string, string>;
    playedCount: number;
    djName: string | null;
  } | null>(null);
  const [showPath, setShowPath] = useState(false);

  useEffect(() => {
    if (state !== 'Recap' || !recapId || !myId) return;
    setRecapData(null);
    let cancelled = false;
    void (async () => {
      try {
        const session = recap!;
        const [route, points, participants, queue, playback] =
          await Promise.all([
            session.route_id
              ? fetchRoute(session.route_id).catch(() => null)
              : Promise.resolve(null),
            fetchSessionTrack(recapId, myId).catch(() => [] as TrackPoint[]),
            fetchParticipants(recapId).catch(() => []),
            fetchSessionQueue(recapId).catch(() => []),
            fetchPlaybackState(recapId).catch(() => null),
          ]);
        const names = new Map<string, string>();
        await Promise.all(
          participants.map(async (p) => {
            const prof = await fetchProfile(p.user_id).catch(() => null);
            if (prof) names.set(p.user_id, prof.username);
          })
        );
        let djName: string | null = null;
        if (playback?.dj_user_id) {
          const dj = await fetchProfile(playback.dj_user_id).catch(() => null);
          djName = dj?.username ?? null;
        }
        if (!cancelled) {
          setRecapData({
            route,
            points,
            summary: summarizeTrack(points),
            participants,
            names,
            playedCount: queue.filter((q) => q.status === 'played').length,
            djName,
          });
        }
      } catch {
        // Recap still renders its session basics without the extras.
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, recapId, myId]);

  const [endArmed, setEndArmed] = useState(false);

  // ---- Shared no-session body --------------------------------------
  const renderStatsCard = () => {
    if (!stats) return null;
    const tiles: [string, string][] = [
      ['RIDES', `${stats.total_rides}`],
      ['DISTANCE', `${formatMi(stats.total_distance_m)} mi`],
      ['MOVING', formatDuration(stats.total_moving_s)],
      ['LONGEST', `${formatMi(stats.longest_ride_m)} mi`],
    ];
    return (
      <View className="gap-2.5 rounded-2xl border border-line bg-panel p-4">
        <Text className="font-mono text-[11px] tracking-[2px] text-accent">
          YOUR TOTALS
        </Text>
        <View className="flex-row flex-wrap gap-2">
          {tiles.map(([label, value]) => (
            <View
              key={label}
              className="min-w-[47%] flex-1 rounded-xl bg-panel2 px-3 py-2.5"
            >
              <Text className="font-mono text-[10px] tracking-[1px] text-muted">
                {label}
              </Text>
              <Text className="text-[17px] font-bold text-fog">{value}</Text>
            </View>
          ))}
        </View>
        {(stats.total_elevation_m > 0 || stats.current_streak_weeks > 0) && (
          <Text className="text-[12px] text-muted">
            Elevation {Math.round(stats.total_elevation_m * 3.28084)} ft
            {stats.current_streak_weeks > 0
              ? ` · streak ${stats.current_streak_weeks} wk`
              : ''}
          </Text>
        )}
      </View>
    );
  };

  const renderDiscover = (excludeIds: ReadonlySet<string>) => {
    const list = discover.filter((s) => !excludeIds.has(s.session_id));
    if (list.length === 0) return null;
    return (
      <View className="gap-2">
        <Text className="font-mono text-[11px] tracking-[2px] text-accent">
          DISCOVER
        </Text>
        <Text className="text-[13px] text-muted">
          Open sessions from friends and the public list.
        </Text>
        {joinError && (
          <Text className="rounded-xl border border-line bg-panel px-3 py-2 text-[13px] text-danger">
            {joinError}
          </Text>
        )}
        {list.map((s) => {
          const expanded = expandedSession === s.session_id;
          return (
            <View
              key={s.session_id}
              className="gap-1.5 rounded-2xl border border-line bg-panel px-4 py-3.5"
            >
              <Text className="text-[16px] font-bold text-fog">{s.title}</Text>
              <Text className="text-[13px] text-muted">
                @{discoverHosts.get(s.session_id) ?? 'rider'} · {startLine(s)} ·{' '}
                {s.visibility}
              </Text>
              {expanded ? (
                <>
                  {s.description ? (
                    <Text className="text-[13px] leading-5 text-muted">
                      {s.description}
                    </Text>
                  ) : null}
                  <Text className="text-[13px] text-muted">
                    {s.max_participants
                      ? `Up to ${s.max_participants} riders`
                      : 'No rider cap'}
                    {s.is_no_drop ? ' · no-drop' : ''}
                  </Text>
                  <LimeButton
                    label={joinBusy === s.session_id ? 'Joining...' : 'Join session'}
                    disabled={joinBusy !== null}
                    onPress={() => void handleJoin(s)}
                  />
                  <Pressable onPress={() => setExpandedSession(null)}>
                    <Text className="text-[13px] font-bold text-muted">
                      Hide details
                    </Text>
                  </Pressable>
                </>
              ) : (
                <Pressable onPress={() => setExpandedSession(s.session_id)}>
                  <Text className="text-[13px] font-bold text-accent">
                    View details ›
                  </Text>
                </Pressable>
              )}
            </View>
          );
        })}
      </View>
    );
  };

  const renderNoSessionBody = (opts: {
    invitedIds: ReadonlySet<string>;
    invitePending: boolean;
  }) => (
    <>
      {renderStatsCard()}
      <View className="gap-2">
        {opts.invitePending ? (
          <>
            <LimeButton
              label="Create Session"
              onPress={() => {
                requestPlanIntent({ kind: 'create' });
                onNavigate('plan');
              }}
            />
            <GhostButton label="Find a Session" onPress={() => onNavigate('plan')} />
          </>
        ) : (
          <>
            <LimeButton label="Find a Session" onPress={() => onNavigate('plan')} />
            <GhostButton
              label="Create Session"
              onPress={() => {
                requestPlanIntent({ kind: 'create' });
                onNavigate('plan');
              }}
            />
          </>
        )}
      </View>
      {renderDiscover(opts.invitedIds)}
    </>
  );

  const renderNoSession = () => (
    <>
      <Kicker>PACELOCK · NOW</Kicker>
      <Text className="text-[28px] font-bold text-fog">No current session</Text>
      <Text className="text-[15px] text-muted">
        Plan a ride, or join one below.
      </Text>
      {renderNoSessionBody({ invitedIds: new Set(), invitePending: false })}
    </>
  );

  const renderInvitePending = () => {
    const shown = invites.slice(0, 2);
    const invitedIds = new Set(invites.map((d) => d.session?.session_id ?? ''));
    return (
      <>
        <View className="flex-row items-start justify-between">
          <Kicker>PACELOCK · NOW</Kicker>
          <Badge label={`${invites.length} INVITES`} tone="amber" />
        </View>
        <Text className="text-[28px] font-bold text-fog">
          You've been invited
        </Text>
        <Text className="text-[15px] text-muted">
          You have no current session, so you can join one.
        </Text>
        {inviteError && (
          <Text className="rounded-xl border border-line bg-panel px-3 py-2 text-[13px] text-danger">
            {inviteError}
          </Text>
        )}
        {shown.map((d) => {
          const s = d.session;
          const expanded = expandedInvite === d.invite.invite_id;
          return (
            <View
              key={d.invite.invite_id}
              className={`gap-1.5 rounded-2xl border bg-panel px-4 py-3.5 ${expanded ? 'border-warn' : 'border-line'}`}
            >
              <View className="flex-row items-start justify-between">
                <Text className="shrink text-[17px] font-bold text-fog">
                  {s?.title ?? 'Ride invite'}
                </Text>
                <Text className="font-mono text-[10px] font-bold tracking-[1px] text-warn">
                  PENDING
                </Text>
              </View>
              <Text className="text-[13px] text-muted">
                Invited by @{d.inviterName} · Host
              </Text>
              {expanded && s ? (
                <>
                  <Text className="text-[13px] text-muted">
                    {startLine(s)}
                    {d.meetLabel ? ` · Meet: ${d.meetLabel}` : ''}
                  </Text>
                  {d.route && (
                    <Text className="text-[13px] text-muted">
                      Route: {d.route.name} · {formatMi(d.route.distance_m)} mi
                      {s.is_no_drop ? ' · No-drop' : ''} · {s.visibility}
                    </Text>
                  )}
                  <View className="mt-1 gap-2">
                    <LimeButton
                      label={inviteBusy === d.invite.invite_id ? 'Joining...' : 'Accept & Join'}
                      disabled={inviteBusy !== null}
                      onPress={() => void handleInvite(d, true)}
                    />
                    <GhostButton
                      label="Decline"
                      danger
                      disabled={inviteBusy !== null}
                      onPress={() => void handleInvite(d, false)}
                    />
                  </View>
                </>
              ) : (
                <Pressable onPress={() => setExpandedInvite(d.invite.invite_id)}>
                  <Text className="text-[13px] font-bold text-accent">
                    View details ›
                  </Text>
                </Pressable>
              )}
            </View>
          );
        })}
        {invites.length > 2 && (
          <GhostButton
            label={`View All in Crew (${invites.length})`}
            onPress={() => onNavigate('crew')}
          />
        )}
        <Text className="rounded-xl border border-line bg-panel px-3 py-2.5 text-[13px] leading-5 text-muted">
          Accepting joins that session immediately, and you'll land in its Lobby.
        </Text>
        {renderNoSessionBody({ invitedIds, invitePending: true })}
      </>
    );
  };

  // ---- Lobby -------------------------------------------------------
  const renderLobby = (session: RideSessionRow) => {
    const isHost = session.host_id === myId;
    const d = lobbyData;
    const joined = (d?.participants ?? []).filter(
      (p) => p.status !== 'left' && p.status !== 'dropped'
    );
    const hostName = d?.names.get(session.host_id) ?? 'host';
    const invitable = lobbyFriends.filter(
      (f) =>
        f.friend !== null &&
        !(d?.participants ?? []).some(
          (p) => p.user_id === f.friend!.user_id && p.status !== 'left'
        )
    );
    return (
      <>
        <View className="flex-row items-start justify-between">
          <Kicker>PACELOCK · NOW</Kicker>
          <Badge label="LOBBY" tone="accent" />
        </View>
        <Text className="text-[28px] font-bold text-fog">{session.title}</Text>
        <Text className="text-[14px] text-muted">
          Hosted by @{hostName} · {startLine(session)}
        </Text>
        {lobbyError && (
          <Text className="rounded-xl border border-line bg-panel px-3 py-2 text-[13px] text-danger">
            {lobbyError}
          </Text>
        )}
        {actionError && (
          <Text className="rounded-xl border border-line bg-panel px-3 py-2 text-[13px] text-danger">
            {actionError}
          </Text>
        )}
        {d?.route ? (
          <View className="gap-2.5">
            <RoutePreview coords={routeLatLngs(d.route)} height={170} />
            <Text className="text-[14px] text-fog">
              {routeMeta(d.route)}
              <Text className="text-muted">
                {'  '}Meet: {d.meetLabel ?? 'route start'}
              </Text>
            </Text>
            <View className="flex-row flex-wrap gap-1.5">
              {session.is_no_drop && (
                <View className="rounded-full bg-panel2 px-2.5 py-1">
                  <Text className="font-mono text-[10px] font-bold text-accent">
                    NO-DROP
                  </Text>
                </View>
              )}
              <View className="rounded-full bg-panel2 px-2.5 py-1">
                <Text className="font-mono text-[10px] font-bold text-muted">
                  {session.visibility.toUpperCase()}
                </Text>
              </View>
              <View className="rounded-full bg-panel2 px-2.5 py-1">
                <Text className="font-mono text-[10px] font-bold text-muted">
                  {joined.length}
                  {session.max_participants
                    ? ` / ${session.max_participants}`
                    : ''}{' '}
                  RIDERS
                </Text>
              </View>
            </View>
          </View>
        ) : (
          <Text className="rounded-xl border border-line bg-panel px-3 py-2.5 text-[13px] leading-5 text-muted">
            No route attached to this ride yet.
          </Text>
        )}

        <View className="gap-1.5">
          <View className="flex-row items-center justify-between">
            <Text className="font-mono text-[11px] tracking-[2px] text-accent">
              PACK · {joined.length} JOINED
            </Text>
            <Pressable onPress={() => setLobbyTick((t) => t + 1)}>
              <Text className="text-[12px] font-bold text-muted">Refresh</Text>
            </Pressable>
          </View>
          {!d && !lobbyError && (
            <Text className="text-[13px] text-muted">Loading the pack...</Text>
          )}
          {joined.map((p) => (
            <View key={p.user_id} className="flex-row items-center gap-2 py-0.5">
              <View className="h-2.5 w-2.5 rounded-full bg-accent" />
              <Text className="text-[14px] text-fog">
                @{d?.names.get(p.user_id) ?? 'rider'}
                <Text className="text-muted">
                  {p.role === 'host' ? ' · host' : ''}
                  {p.user_id === myId ? ' · you' : ''}
                </Text>
              </Text>
            </View>
          ))}
        </View>

        {lobbyMusic && (
          <Text className="rounded-xl border border-line bg-panel px-3 py-2.5 text-[13px] text-muted">
            ♪{' '}
            {lobbyMusic.queuedCount > 0
              ? `Queue · ${lobbyMusic.queuedCount} track${lobbyMusic.queuedCount === 1 ? '' : 's'}`
              : 'No tracks queued yet'}
            {lobbyMusic.djName ? ` · DJ @${lobbyMusic.djName}` : ''}
          </Text>
        )}

        {isHost ? (
          <View className="gap-2">
            <LimeButton
              label={actionBusy ? 'Starting...' : 'Start the ride'}
              disabled={actionBusy}
              onPress={() =>
                void runAction(async () => {
                  await setSessionStatus(session.session_id, 'active');
                })
              }
            />
            <View className="flex-row gap-2">
              <View className="flex-1">
                <GhostButton
                  label="Invite friends"
                  onPress={() => setShowInvitePanel((v) => !v)}
                />
              </View>
              <View className="flex-1">
                <GhostButton
                  label="Leave"
                  danger
                  disabled={actionBusy}
                  onPress={() =>
                    void runAction(async () => {
                      if (!myId) return;
                      await setMyParticipantStatus(
                        session.session_id,
                        myId,
                        'left'
                      );
                    })
                  }
                />
              </View>
            </View>
          </View>
        ) : (
          <View className="gap-2">
            <Text className="rounded-xl border border-line bg-panel px-3 py-3 text-center text-[14px] text-muted">
              Waiting for host to start
            </Text>
            <GhostButton
              label="Leave"
              danger
              disabled={actionBusy}
              onPress={() =>
                void runAction(async () => {
                  if (!myId) return;
                  await setMyParticipantStatus(session.session_id, myId, 'left');
                })
              }
            />
          </View>
        )}

        {isHost && showInvitePanel && (
          <View className="gap-2 rounded-2xl border border-line bg-panel p-4">
            <Text className="font-mono text-[11px] tracking-[2px] text-accent">
              INVITE FRIENDS
            </Text>
            {inviteSendError && (
              <Text className="text-[13px] text-danger">{inviteSendError}</Text>
            )}
            {invitable.length === 0 ? (
              <Text className="text-[13px] leading-5 text-muted">
                No friends left to invite. Everyone you know is already in
                this session or has left it.
              </Text>
            ) : (
              invitable.map((f) => {
                const friend = f.friend;
                if (!friend) return null;
                const sent = sentInvites.has(friend.user_id);
                return (
                  <View
                    key={friend.user_id}
                    className="flex-row items-center justify-between"
                  >
                    <Text className="text-[14px] text-fog">
                      @{friend.username}
                    </Text>
                    <Pressable
                      className={`rounded-full border border-line px-3 py-1.5 ${sent ? 'opacity-50' : ''}`}
                      disabled={sent}
                      onPress={() => {
                        if (!myId) return;
                        setInviteSendError(null);
                        void sendInvite(session.session_id, myId, friend.user_id)
                          .then(() =>
                            setSentInvites((prev) => new Set(prev).add(friend.user_id))
                          )
                          .catch((err: unknown) =>
                            setInviteSendError(
                              err instanceof Error
                                ? err.message
                                : 'Could not send that invite.'
                            )
                          );
                      }}
                    >
                      <Text className="text-[12px] font-bold text-accent">
                        {sent ? 'Invited' : 'Invite'}
                      </Text>
                    </Pressable>
                  </View>
                );
              })
            )}
          </View>
        )}
        {isHost && (
          <Text className="text-center text-[12px] text-muted">
            Guests see "Waiting for host to start" instead of Start.
          </Text>
        )}
      </>
    );
  };

  // ---- Ride Mode ----------------------------------------------------
  const renderRide = (session: RideSessionRow) => {
    const isHost = session.host_id === myId;
    const paused = session.status === 'paused';
    return (
      <View className="flex-1">
        <ComplicationsView
          onNavigate={(t) => {
            if (t === 'music') onNavigate('music');
          }}
        />
        <View className="gap-2 border-t border-line bg-panel px-5 py-3">
          {actionError && (
            <Text className="text-[13px] text-danger">{actionError}</Text>
          )}
          {paused && (
            <Text className="text-[13px] text-warn">
              Paused for everyone. Anyone can resume.
            </Text>
          )}
          <View className="flex-row gap-2">
            <View className="flex-1">
              <GhostButton
                label={paused ? 'Resume for everyone' : 'Pause for everyone'}
                disabled={actionBusy}
                onPress={() => {
                  setEndArmed(false);
                  void runAction(async () => {
                    await setSessionStatus(
                      session.session_id,
                      paused ? 'active' : 'paused'
                    );
                  });
                }}
              />
            </View>
            <View className="flex-1">
              {isHost ? (
                <GhostButton
                  label={endArmed ? 'Tap again to end' : 'End ride'}
                  danger
                  disabled={actionBusy}
                  onPress={() => {
                    if (!endArmed) {
                      setEndArmed(true);
                      return;
                    }
                    setEndArmed(false);
                    void runAction(async () => {
                      await setSessionStatus(session.session_id, 'completed');
                    });
                  }}
                />
              ) : (
                <GhostButton
                  label="Leave"
                  danger
                  disabled={actionBusy}
                  onPress={() =>
                    void runAction(async () => {
                      if (!myId) return;
                      await setMyParticipantStatus(
                        session.session_id,
                        myId,
                        'left'
                      );
                    })
                  }
                />
              )}
            </View>
          </View>
        </View>
      </View>
    );
  };

  // ---- Recap ---------------------------------------------------------
  const renderRecap = (session: RideSessionRow) => {
    const d = recapData;
    const cancelled = session.status === 'cancelled';
    const startIso = session.started_at ?? session.created_at;
    const endIso = session.ended_at ?? session.started_at ?? session.created_at;
    const summary = d?.summary ?? null;
    const routeDone =
      summary && d?.route && d.route.distance_m > 0
        ? Math.min(100, Math.round((summary.distanceM / d.route.distance_m) * 100))
        : null;
    const mph = (mps: number) => mps * 2.23694;
    const tiles: { label: string; value: string; onPress?: () => void }[] =
      summary
        ? [
            { label: 'DISTANCE', value: `${formatMi(summary.distanceM)} mi` },
            { label: 'MOVING', value: formatMoving(summary.movingS) },
            {
              label: 'AVG / MAX',
              value: `${mph(summary.avgSpeedMps).toFixed(1)} / ${Math.round(mph(summary.maxSpeedMps))}`,
            },
            {
              label: 'ELEV GAIN',
              value:
                summary.elevationGainM != null
                  ? `${Math.round(summary.elevationGainM * 3.28084)} ft`
                  : '—',
            },
            {
              label: 'ROUTE DONE',
              value: routeDone != null ? `${routeDone}%` : '—',
            },
            {
              label: 'YOUR PATH',
              value: showPath ? 'Hide' : 'Map ›',
              onPress: () => setShowPath((v) => !v),
            },
          ]
        : [];
    const finished = (d?.participants ?? []).filter(
      (p) => p.status !== 'left' && p.status !== 'dropped'
    );
    const dropped = (d?.participants ?? []).filter((p) => p.status === 'dropped');
    const left = (d?.participants ?? []).filter((p) => p.status === 'left');
    return (
      <>
        <View className="flex-row items-start justify-between">
          <Kicker>PACELOCK · NOW</Kicker>
          <Badge
            label={cancelled ? 'CANCELLED' : '✓ COMPLETED'}
            tone={cancelled ? 'amber' : 'accent'}
          />
        </View>
        <Text className="text-[28px] font-bold text-fog">
          {cancelled ? 'Ride cancelled' : 'Ride complete'}
        </Text>
        <Text className="text-[14px] text-muted">
          {session.title} · {formatDay(startIso)} {formatClock(startIso)}–
          {formatClock(endIso)}
        </Text>

        {summary ? (
          <>
            <Text className="font-mono text-[11px] tracking-[2px] text-accent">
              YOUR RIDE · FROM YOUR RECORDED TRACK
            </Text>
            <View className="flex-row flex-wrap gap-2">
              {tiles.map((t) => {
                const inner = (
                  <>
                    <Text className="font-mono text-[10px] tracking-[1px] text-muted">
                      {t.label}
                    </Text>
                    <Text
                      className={`text-[19px] font-bold ${t.label === 'ROUTE DONE' ? 'text-accent' : 'text-fog'}`}
                    >
                      {t.value}
                    </Text>
                  </>
                );
                return t.onPress ? (
                  <Pressable
                    key={t.label}
                    className="min-w-[30%] flex-1 rounded-xl border border-line bg-panel px-3 py-2.5"
                    onPress={t.onPress}
                  >
                    {inner}
                  </Pressable>
                ) : (
                  <View
                    key={t.label}
                    className="min-w-[30%] flex-1 rounded-xl border border-line bg-panel px-3 py-2.5"
                  >
                    {inner}
                  </View>
                );
              })}
            </View>
            {showPath && d && d.points.length > 1 && (
              <RoutePreview
                coords={d.points.map((p) => ({ lat: p.lat, lng: p.lng }))}
                height={220}
              />
            )}
          </>
        ) : (
          <Text className="rounded-xl border border-line bg-panel px-3 py-2.5 text-[13px] leading-5 text-muted">
            No recorded track for this ride, so there are no personal stats
            for this recap. Location sharing saves a ping every few seconds
            while you ride; with it off, nothing is recorded.
          </Text>
        )}

        {stats && stats.total_rides > 0 && (
          <View className="gap-1 rounded-2xl border border-line bg-panel p-4">
            <Text className="font-mono text-[11px] tracking-[2px] text-accent">
              NEW TOTALS
            </Text>
            <Text className="text-[14px] text-fog">
              {stats.total_rides} rides · {formatMi(stats.total_distance_m)} mi
              <Text className="text-muted">
                {' '}· longest {formatMi(stats.longest_ride_m)} mi
              </Text>
            </Text>
          </View>
        )}

        {d && d.participants.length > 0 && (
          <View className="gap-1.5 rounded-2xl border border-line bg-panel p-4">
            <Text className="font-mono text-[11px] tracking-[2px] text-accent">
              PACK FINISHED
            </Text>
            <View className="flex-row flex-wrap gap-x-3 gap-y-1">
              {finished.map((p) => (
                <Text key={p.user_id} className="text-[14px] text-fog">
                  ✓ @{d.names.get(p.user_id) ?? 'rider'}
                </Text>
              ))}
              {dropped.map((p) => (
                <Text key={p.user_id} className="text-[14px] text-muted">
                  (dropped @{d.names.get(p.user_id) ?? 'rider'})
                </Text>
              ))}
              {left.map((p) => (
                <Text key={p.user_id} className="text-[14px] text-muted">
                  (@{d.names.get(p.user_id) ?? 'rider'} left)
                </Text>
              ))}
            </View>
            {d.playedCount > 0 && (
              <Text className="text-[13px] text-muted">
                ♪ {d.playedCount} tracks played
                {d.djName ? ` · DJ @${d.djName}` : ''}
              </Text>
            )}
          </View>
        )}

        <View className="gap-2">
          <LimeButton
            label="Done"
            onPress={() => {
              setRecapSession(null);
              setLastSeen(null);
              void refreshActiveSession();
            }}
          />
          <GhostButton
            label={session.route_id ? 'Plan this route again' : 'Plan a new ride'}
            onPress={() => {
              if (session.route_id) {
                requestPlanIntent({ kind: 'useRoute', routeId: session.route_id });
              }
              onNavigate('plan');
            }}
          />
        </View>
      </>
    );
  };

  // ---- Screen ---------------------------------------------------------
  if (membershipLoading && !activeSession) {
    return (
      <View className="flex-1 items-center justify-center bg-ink px-6">
        <Text className="text-center text-[20px] font-semibold text-fog">
          Checking your session…
        </Text>
      </View>
    );
  }

  if (membershipError) {
    return (
      <View className="flex-1 items-center justify-center bg-ink px-6">
        <Text className="text-center text-[20px] font-semibold text-fog">
          {membershipError}
        </Text>
        <Text className="mt-2 text-center text-[14px] leading-5 text-muted">
          NOW could not tell whether you are in a session. Check your
          connection and try again.
        </Text>
      </View>
    );
  }

  if (state === 'Ride Mode' && activeSession) {
    return renderRide(activeSession);
  }

  return (
    <ScrollView className="flex-1 bg-ink">
      <View className="gap-4 px-5 py-6">
        {state === 'No Session' && renderNoSession()}
        {state === 'Invite Pending' && renderInvitePending()}
        {state === 'Lobby' && activeSession && renderLobby(activeSession)}
        {state === 'Recap' && recap && renderRecap(recap)}
      </View>
    </ScrollView>
  );
}
