/**
 * Complications view: the handlebar screen. One glanceable view for
 * the ride itself, built for a phone mounted on the bars and set up
 * before rolling:
 *
 * - Your live stats up top: speed (big), elapsed time, distance,
 *   average speed, all from this phone's GPS.
 * - A real map (Esri World Street Map tiles) with the planned route
 *   drawn on it, your ridden trail, and a marker per rider at their
 *   latest live fix.
 * - A rider strip with everyone's current speed.
 * - The pack's music at the bottom: what is playing and one big
 *   play/pause target. Changing songs still happens in the Music tab.
 *
 * Location sharing to the pack starts automatically while the
 * session is active, so setup stays in the Pack tab where it belongs.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image, Pressable, ScrollView, Text, View } from 'react-native';
import RideMap from './RideMap';
import type { LatLng } from './rideMapGeometry';
import * as Location from 'expo-location';
import { Music2, Navigation, Pause, Play, X } from 'lucide-react-native';
import { runSessionAudio } from '../music/sessionAudio';
import { useAuth } from '../auth/AuthProvider';
import { useActiveSession } from '../session/ActiveSessionContext';
import { fetchParticipants } from '../services/sessionsService';
import { fetchProfile, updateProfile } from '../services/profilesService';
import { fetchLatestPings, fetchRoute } from '../services/rideDataService';
import {
  distanceToRouteM,
  fetchNavigation,
  formatNavDistance,
  type NavStep,
} from '../services/navigationService';
import {
  broadcastSharingStopped,
  startLocationSharing,
  subscribeToLocationFixes,
  type LiveFix,
  type LocationSharingHandle,
} from '../services/liveLocationService';
import {
  fetchPlaybackState,
  fetchSessionQueueWithTracks,
  updatePlaybackState,
  type QueueEntry,
} from '../services/musicDataService';
import {
  subscribeToTableChanges,
  supabase,
} from '../services/supabaseClient';
import { appleMusicProvider } from '../music/providers/AppleMusicProvider';
import {
  clearPackAutoplayBlocked,
  isPackAutoplayBlocked,
  isPackPlaybackFresh,
  resolvablePackTrack,
  subscribePackAutoplayBlocked,
} from './PackPlaybackFollower';
import type { SessionPlaybackStateRow } from '../services/database.types';
export type ShellTab = 'ride' | 'pack' | 'music';

const MPS_TO_MPH = 2.23694;
const STALE_PING_MS = 2 * 60 * 1000;

type NavState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | {
      status: 'active';
      steps: NavStep[];
      index: number;
      distToNextM: number | null;
      offRoute: boolean;
    }
  | { status: 'arrived' };

function haversineM(a: LatLng, b: LatLng): number {
  const R = 6371000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) *
      Math.cos((b.lat * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}
function mph(mps: number | null | undefined): number | null {
  if (mps === null || mps === undefined || mps < 0) return null;
  return mps * MPS_TO_MPH;
}
function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hh = Math.floor(total / 3600);
  const mm = Math.floor((total % 3600) / 60);
  const ss = total % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return hh > 0 ? `${p(hh)}:${p(mm)}:${p(ss)}` : `${p(mm)}:${p(ss)}`;
}
export default function ComplicationsView({
  onNavigate,
}: {
  onNavigate: (tab: ShellTab) => void;
}) {
  const auth = useAuth();
  const myId = auth.user?.id ?? null;
  const { activeSession, participationKey, membershipError } = useActiveSession();
  const sessionId = activeSession?.session_id ?? null;
  const isActive = activeSession?.status === 'active';
  const activityKey = participationKey ?? (sessionId && myId ? `${myId}:${sessionId}` : null);
  const activityRef = useRef(activityKey);
  activityRef.current = activityKey;
  const ownerRef = useRef({ key: activityKey, live: true });
  if (ownerRef.current.key !== activityKey) ownerRef.current = { key: activityKey, live: true };
  const activity = ownerRef.current;
  const playbackRequestRef = useRef(0);
  const intervalStartedRef = useRef(Date.now());

  const [names, setNames] = useState<Record<string, string>>({});
  const [fixes, setFixes] = useState<Record<string, LiveFix>>({});
  const [myPos, setMyPos] = useState<LatLng | null>(null);
  const [mySpeed, setMySpeed] = useState<number | null>(null);
  const [trail, setTrail] = useState<LatLng[]>([]);
  const [distanceM, setDistanceM] = useState(0);
  const [routeLine, setRouteLine] = useState<LatLng[]>([]);
  const [routeName, setRouteName] = useState<string | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [center, setCenter] = useState<LatLng | null>(null);
  const [gpsNote, setGpsNote] = useState<string | null>(null);
  const [shareBusy, setShareBusy] = useState(false);
  const [tileError, setTileError] = useState(false);
  const [nav, setNav] = useState<NavState>({ status: 'idle' });
  const navRef = useRef<NavState>(nav);
  navRef.current = nav;
  const routeLineRef = useRef<LatLng[]>([]);
  routeLineRef.current = routeLine;
  const navTickRef = useRef<(pos: LatLng) => void>(() => {});
  const offRouteCountRef = useRef(0);
  const reroutingRef = useRef(false);
  const lastRerouteRef = useRef(0);
  const [now, setNow] = useState(Date.now());
  const [playback, setPlayback] =
    useState<SessionPlaybackStateRow | null>(null);
  const [nowPlaying, setNowPlaying] = useState<QueueEntry | null>(null);
  const [autoplayBlocked, setAutoplayBlocked] = useState(() =>
    isPackAutoplayBlocked(sessionId)
  );
  const [localPlaying, setLocalPlaying] = useState(false);

  useEffect(() => {
    setAutoplayBlocked(isPackAutoplayBlocked(sessionId));
    return subscribePackAutoplayBlocked(() => {
      setAutoplayBlocked(isPackAutoplayBlocked(sessionId));
    });
  }, [sessionId]);

  useEffect(() => {
    let live = true;
    void appleMusicProvider
      .getSnapshot()
      .then((snap) => {
        if (live) setLocalPlaying(Boolean(snap?.isPlaying));
      })
      .catch(() => {});
    const unsub = appleMusicProvider.onStateChange?.((snap) => {
      if (live) setLocalPlaying(Boolean(snap?.isPlaying));
    });
    return () => {
      live = false;
      unsub?.();
    };
  }, []);

  const lastPosRef = useRef<LatLng | null>(null);
  // --- session data: names, route, playback ---
  useEffect(() => {
    activity.live = true;
    setNames({}); setFixes({}); setMyPos(null); setMySpeed(null); setTrail([]);
    setDistanceM(0); setRouteLine([]); setRouteName(null); setRouteError(null);
    setCenter(null); setGpsNote(null); setTileError(false);
    setPlayback(null); setNowPlaying(null); lastPosRef.current = null;
    setNav({ status: 'idle' }); offRouteCountRef.current = 0;
    intervalStartedRef.current = Date.now(); setNow(Date.now());
    return () => { activity.live = false; ++playbackRequestRef.current; };
  }, [activityKey]);

  useEffect(() => {
    if (!sessionId) return;
    let live = true;
    (async () => {
      try {
        const riders = await fetchParticipants(sessionId);
        const map: Record<string, string> = {};
        for (const r of riders) {
          if (!['joined', 'riding', 'paused'].includes(r.status)) continue;
          const profile = await fetchProfile(r.user_id);
          if (!live || !activity.live || activityRef.current !== activityKey) return;
          map[r.user_id] = profile?.username ?? r.user_id.slice(0, 8);
        }
        if (live && activity.live && activityRef.current === activityKey) setNames(map);
      } catch {
        // names are cosmetic here
      }
    })();
    return () => {
      live = false;
    };
  }, [sessionId, activityKey]);

  useEffect(() => {
    if (!activeSession?.route_id) {
      setRouteLine([]);
      setRouteName(null);
      setRouteError(null);
      return;
    }
    let live = true;
    setRouteLine([]); setRouteName(null); setRouteError(null);
    void fetchRoute(activeSession.route_id)
      .then((route) => {
        if (!live || !activity.live || activityRef.current !== activityKey) return;
        if (!route) {
          setRouteError('The attached route could not be found.');
          return;
        }
        const line = route.path.coordinates.map(([lng, lat]) => ({
          lat,
          lng,
        }));
        setRouteLine(line);
        setRouteName(
          `${route.name} · ${(route.distance_m / 1609.34).toFixed(1)} mi`
        );
        setRouteError(null);
        // With no GPS fix yet, frame the route start so the line is on
        // screen instead of waiting off-map somewhere across town.
        if (!lastPosRef.current && line.length > 0) {
          setCenter(line[0]);
        }
      })
      .catch((err: unknown) => {
        if (live && activity.live && activityRef.current === activityKey) {
          setRouteError(
            err instanceof Error ? err.message : 'Route failed to load.'
          );
        }
      });
    return () => {
      live = false;
    };
  }, [activeSession?.route_id, activityKey]);

  const refreshPlayback = useCallback(async () => {
    if (!sessionId) return;
    const request = ++playbackRequestRef.current;
    try {
      const [entries, state] = await Promise.all([
        fetchSessionQueueWithTracks(sessionId),
        fetchPlaybackState(sessionId),
      ]);
      if (!activity.live || activityRef.current !== activityKey || request !== playbackRequestRef.current) return;
      setPlayback(state);
      setNowPlaying(
        entries.find((e) => e.item.queue_item_id === state?.current_item_id) ??
          null
      );
    } catch {
      // music line is best effort on this screen
    }
  }, [sessionId, activityKey]);

  useEffect(() => {
    void refreshPlayback();
    if (!sessionId) return;
    const ch = subscribeToTableChanges('session_playback_state', {
      sessionId,
      onChange: () => void refreshPlayback(),
    });
    return () => {
      if (ch && supabase) void supabase.removeChannel(ch);
    };
  }, [sessionId, refreshPlayback]);

  // --- pack fixes: catch-up pings, then the live broadcast ---
  // The ping catch-up re-runs on an interval, not just once at open:
  // a rider who starts sharing after this screen opened (the normal
  // case for someone who joins the session late) has no stored ping
  // at first load, and if their broadcasts miss for any reason they
  // would otherwise never appear on the map at all. Merges are
  // freshness-checked, so a stale ping can never overwrite a newer
  // live fix.
  useEffect(() => {
    if (!sessionId) return;
    let live = true;
    const stoppedAt: Record<string, number> = {};
    const current = () =>
      live && activity.live && activityRef.current === activityKey;
    const seed = async () => {
      try {
        const latest = await fetchLatestPings(sessionId);
        if (!current()) return;
        setFixes((prev) => {
          const cutoff = Date.now() - STALE_PING_MS;
          const next = { ...prev };
          for (const [userId, ping] of latest) {
            if (userId === myId) continue;
            const stop = stoppedAt[userId];
            if (stop && Date.parse(ping.recorded_at) <= stop) continue;
            if (Date.parse(ping.recorded_at) < cutoff) continue;
            const existing = next[userId];
            if (
              existing &&
              Date.parse(existing.recordedAt) >= Date.parse(ping.recorded_at)
            ) {
              continue;
            }
            next[userId] = {
              userId,
              lat: ping.location.coordinates[1],
              lng: ping.location.coordinates[0],
              speedMps: ping.speed_mps,
              headingDeg: ping.heading_deg,
              recordedAt: ping.recorded_at,
            };
          }
          for(const id of Object.keys(next)) {
            if (Date.parse(next[id].recordedAt) < cutoff) delete next[id];
          }
          return next;
        });
      } catch {
        // The live broadcast path still flows without the catch-up.
      }
    };
    void seed();
    const reseed = setInterval(() => void seed(), 15000);
    const unsubscribe = subscribeToLocationFixes(sessionId, (fix) => {
      if (!current()) return;
      if (fix.userId === myId) return;
      setFixes((prev) => {
        const existing = prev[fix.userId];
        if (
          existing &&
          Date.parse(existing.recordedAt) > Date.parse(fix.recordedAt)
        ) {
          return prev;
        }
        return { ...prev, [fix.userId]: fix };
      });
    },
    (userId, at) => {
      if (!current() || userId === myId) return;
      stoppedAt[userId] = Date.parse(at);
      setFixes((prev) => {
        if (!prev[userId]) return prev;
        const {[userId]: _gone, ...rest} = prev;
        return rest;
      });
    }
  );
   
    return () => {
      live = false;
      clearInterval(reseed);
      unsubscribe();
    };
  }, [sessionId, myId, activityKey]);

  // --- turn-by-turn navigation (per rider, local to this phone) ---
  const startNavigation = async () => {
    if (routeLineRef.current.length < 2 || navRef.current.status === 'loading') return;
    setNav({ status: 'loading' });
    try {
      const { steps, geometry } = await fetchNavigation(routeLineRef.current);
      if (steps.length < 2) {
        throw new Error('Directions came back empty for this route.');
      }
      // The steps and the drawn line now come from the same response,
      // so they cannot disagree.
      setRouteLine(geometry);
      offRouteCountRef.current = 0;
      setNav({ status: 'active', steps, index: 0, distToNextM: null, offRoute: false });
    } catch (err) {
      setNav({
        status: 'error',
        message: err instanceof Error ? err.message : 'Could not get directions.',
      });
    }
  };

  const maybeReroute = async (pos: LatLng) => {
    if (reroutingRef.current) return;
    if (Date.now() - lastRerouteRef.current < 20000) return;
    reroutingRef.current = true;
    lastRerouteRef.current = Date.now();
    try {
      const line = routeLineRef.current;
      let nearest = 0;
      let best = Infinity;
      line.forEach((p, i) => {
        const d = haversineM(pos, p);
        if (d < best) {
          best = d;
          nearest = i;
        }
      });
      const remaining = [pos, ...line.slice(nearest + 1)];
      if (remaining.length < 2) return;
      const { steps, geometry } = await fetchNavigation(remaining);
      setRouteLine(geometry);
      offRouteCountRef.current = 0;
      setNav((prev) =>
        prev.status === 'active'
          ? { status: 'active', steps, index: 0, distToNextM: null, offRoute: false }
          : prev
      );
    } catch {
      // Keep the old steps; the banner keeps showing Off route.
    } finally {
      reroutingRef.current = false;
    }
  };

  navTickRef.current = (pos: LatLng) => {
    const current = navRef.current;
    if (current.status !== 'active') return;
    let updated = current;
    const line = routeLineRef.current;
    if (line.length > 1) {
      if (distanceToRouteM(pos, line) > 50) {
        offRouteCountRef.current += 1;
        if (offRouteCountRef.current >= 2) {
          if (!updated.offRoute) updated = { ...updated, offRoute: true };
          void maybeReroute(pos);
        }
      } else if (offRouteCountRef.current !== 0) {
        offRouteCountRef.current = 0;
        if (updated.offRoute && !reroutingRef.current) {
          updated = { ...updated, offRoute: false };
        }
      }
    }
    const next = current.steps[current.index + 1];
    if (!next) {
      setNav({ status: 'arrived' });
      return;
    }
    const dNext = haversineM(pos, next.location);
    if (dNext < (next.type === 'arrive' ? 30 : 25)) {
      if (next.type === 'arrive') {
        setNav({ status: 'arrived' });
      } else {
        setNav({ ...updated, index: current.index + 1, distToNextM: null });
      }
      return;
    }
    if (updated.distToNextM === null || Math.abs(updated.distToNextM - dNext) > 1) {
      updated = { ...updated, distToNextM: dNext };
    }
    if (updated !== current) setNav(updated);
  };

  // --- own GPS: stats, trail, and sharing to the pack ---
  useEffect(() => {
    if (!sessionId || !myId) return;
    let live = true;
    let poll: ReturnType<typeof setInterval> | null = null;
    let watcher: Location.LocationSubscription | null = null;
    const applyFix = (loc: Location.LocationObject) => {
      if (!live || !activity.live || activityRef.current !== activityKey) return;
      const pos = { lat: loc.coords.latitude, lng: loc.coords.longitude };
      setMyPos(pos);
      setMySpeed(loc.coords.speed ?? null);
      setCenter((c) => {
        if (!c) return pos;
        return haversineM(c, pos) > 60 ? pos : c;
      });
      const last = lastPosRef.current;
      if (last) {
        const seg = haversineM(last, pos);
        if (seg >= 3 && seg <= 200) {
          setDistanceM((d) => d + seg);
          setTrail((t) => [...t.slice(-499), pos]);
        }
      } else {
        setTrail([pos]);
      }
      lastPosRef.current = pos;
      navTickRef.current(pos);
    };
    (async () => {
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (!live || !activity.live || activityRef.current !== activityKey) return;
        if (status !== 'granted') {
          setGpsNote(
            'Location permission is off, so your stats and pack position cannot update.'
          );
          return;
        }
        // One-shot first fix: the map centers immediately instead of
        // waiting on the watcher, whose first delivery can be slow.
        try {
          // Raced against a timeout: on desktop browsers a one-shot fix
          // can hang indefinitely when the OS blocks location at the
          // system level even though the site prompt was allowed.
          const first = await Promise.race([
            Location.getCurrentPositionAsync({
              accuracy: Location.Accuracy.Balanced,
            }),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 6000)),
          ]);
          if (first) applyFix(first);
        } catch {
          // The watcher or poll below will keep trying.
        }
        if (!live || !activity.live || activityRef.current !== activityKey) return;
        try {
          const handle = await Location.watchPositionAsync(
            {
              accuracy: Location.Accuracy.Balanced,
              distanceInterval: 3,
              timeInterval: 1000,
            },
            applyFix
          );
          if (!live || !activity.live || activityRef.current !== activityKey) handle.remove();
          else watcher = handle;
        } catch {
          if (!live || !activity.live || activityRef.current !== activityKey) return;
          // Some web environments reject watchers; poll instead.
          poll = setInterval(() => {
            void Location.getCurrentPositionAsync({
              accuracy: Location.Accuracy.Balanced,
            })
              .then(applyFix)
              .catch(() => {});
          }, 4000);
        }
      } catch (err) {
        if (live && activity.live && activityRef.current === activityKey) {
          setGpsNote(
            err instanceof Error ? `GPS error: ${err.message}` : 'GPS unavailable on this device.'
          );
        }
      }
    })();
    return () => {
      live = false;
      if (poll) clearInterval(poll);
      watcher?.remove();
    };
  }, [sessionId, myId, activityKey]);

  const shareLive = auth.profile?.share_live_location ?? false;

  // The publisher below is gated on the profile's share flag, which
  // defaults off. Without a visible control here, a rider in an
  // active session reasonably assumes the pack can see them when it
  // cannot (verified in a three-rider test: only the rider who had
  // found the Profile toggle was visible to anyone). The banner
  // under the map offers the flip; refreshProfile re-runs the
  // publisher effect, so sharing starts as soon as it lands.
  const enableSharing = async () => {
    if (!myId || shareBusy) return;
    setShareBusy(true);
    try {
      await updateProfile(myId, { share_live_location: true });
      await auth.refreshProfile();
    } catch (err) {
      setGpsNote(
        err instanceof Error
          ? err.message
          : 'Could not turn on location sharing.'
      );
    } finally {
      setShareBusy(false);
    }
  };

  useEffect(() => {
    if (!isActive || !sessionId || !myId || !shareLive) return;
    let live = true;
    let handle: LocationSharingHandle | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    const valid = () => live && activity.live && activityRef.current === activityKey;
    // A failed start used to end sharing for the whole session: the
    // setup is one-shot, so a permission answer that came back
    // undetermined on the first ask (or any transient GPS error)
    // left the rider invisible until they happened to remount the
    // screen. Retry a few times while this screen is live.
    const attempt = (triesLeft: number) => {
      if (!valid()) return;
      void startLocationSharing(sessionId, myId, reason => { if (valid()) setGpsNote(reason); }, valid).then(created => {
        if (!valid()) { void created?.stop(); return; }
        if (created) { handle = created; return; }
        if (triesLeft > 0) retryTimer = setTimeout(() => attempt(triesLeft - 1), 8000);
      }).catch(err => { if (valid()) setGpsNote(err instanceof Error ? err.message : 'GPS unavailable.'); });
    };
    attempt(5);
    return () => { live = false; if (retryTimer) clearTimeout(retryTimer); void handle?.stop(); };
  }, [isActive, sessionId, myId, activityKey, shareLive]);

  const prevShareLiveRef = useRef(shareLive);
  useEffect(() => {
    const was = prevShareLiveRef.current;
    prevShareLiveRef.current = shareLive;
    if(was && !shareLive && isActive && sessionId && myId) {
      broadcastSharingStopped(sessionId, myId);
    }
  }, [shareLive, isActive, sessionId, myId]);

  // --- elapsed clock ---
  useEffect(() => {
    if (!isActive) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [isActive]);

  const startedAt = activeSession?.started_at ?? activeSession?.created_at;
  const elapsedMs =
    isActive && startedAt ? Math.max(0, now - Math.max(new Date(startedAt).getTime(), intervalStartedRef.current)) : 0;
  const distanceMi = distanceM / 1609.34;
  const avgMph =
    elapsedMs > 60000 ? distanceMi / (elapsedMs / 3600000) : mph(mySpeed);
  const mySpeedMph = mph(mySpeed);

  const riders = useMemo(() => {
    const list = Object.values(fixes).map((fix) => ({
      userId: fix.userId,
      name: names[fix.userId] ?? fix.userId.slice(0, 8),
      speed: mph(fix.speedMps),
      fix,
    }));
    return list.sort((a, b) => a.name.localeCompare(b.name));
  }, [fixes, names]);

  const mapCenter: LatLng | null =
    center ?? myPos ?? riders[0]?.fix ?? routeLine[0] ?? null;

  const effectivePlaying =
    Boolean(playback?.is_playing) &&
    !autoplayBlocked &&
    (isPackPlaybackFresh(playback?.position_updated_at) || localPlaying);

  const handleToggleMusic = async () => {
    if (!sessionId) return;
    const next = !effectivePlaying;
    const packTrack = resolvablePackTrack(nowPlaying?.track);
    const packTrackId = packTrack?.providerIds.apple ?? null;
    if (next) clearPackAutoplayBlocked(sessionId);
    const audioWork = runSessionAudio(
      () => activity.live && activityRef.current === activityKey,
      async () => {
        if (!next) {
          await appleMusicProvider.pause();
          return;
        }
        const snap = await appleMusicProvider.getSnapshot();
        const loaded = Boolean(snap && snap.kind !== null && snap.trackKey);
        const mine = Boolean(
          loaded && packTrackId && snap!.trackKey === packTrackId
        );
        if (mine && snap?.isPlaying) return;
        if (mine) {
          await appleMusicProvider.resume();
          return;
        }
        if (packTrack) {
          const auth = await appleMusicProvider.getAuthState();
          if (auth?.isConnected) {
            await appleMusicProvider.playTrack(packTrack, 0);
          }
        }
      }
    ).catch(() => {
      // This phone may not be the one playing; the shared flag below
      // is what the playing phone follows.
    });
    if (!activity.live || activityRef.current !== activityKey) return;
    await updatePlaybackState(sessionId, { is_playing: next }).catch(() => {});
    void refreshPlayback();
    await audioWork;
  };

  if (!activeSession) {
    return (
      <View className="flex-1 items-center justify-center bg-ink px-6">
        <Text className="text-center text-[20px] font-semibold text-fog">
          {membershipError ?? 'No active session'}
        </Text>
        <Text className="mt-2 text-center text-[14px] leading-5 text-muted">
          Set up the ride in the Pack tab first. Once a session is active,
          this screen shows your speed, the pack on the map, and the music.
        </Text>
        <Pressable
          className="mt-5 rounded-xl bg-accent px-5 py-3"
          onPress={() => onNavigate('pack')}
        >
          <Text className="text-[14px] font-semibold text-ink">Open Pack</Text>
        </Pressable>
      </View>
    );
  }

  const navNext =
    nav.status === 'active' ? nav.steps[nav.index + 1] : undefined;
  const navThen =
    nav.status === 'active' ? nav.steps[nav.index + 2] : undefined;

  return (
    <View className="flex-1 bg-ink">
      <View className="flex-row items-center justify-between px-5 pb-1 pt-4">
        <Text className="shrink text-[16px] font-semibold text-fog" numberOfLines={1}>
          {activeSession.title}
        </Text>
        <Text
          className={`font-mono text-[11px] tracking-[1.5px] ${isActive ? 'text-accent' : 'text-muted'}`}
        >
          {isActive ? '● LIVE' : activeSession.status.toUpperCase()}
        </Text>
      </View>

      {activeSession.route_id ? (
        <Text
          className={`px-5 pb-1 font-mono text-[11px] ${routeError ? 'text-warn' : 'text-muted'}`}
          numberOfLines={1}
        >
          {routeError
            ? `Route problem: ${routeError}`
            : routeName
              ? `Route: ${routeName}`
              : 'Loading route...'}
        </Text>
      ) : null}

      <View className="flex-row items-end justify-between px-5 pb-2">
        <View>
          <Text className="text-[64px] font-extrabold leading-[64px] text-fog">
            {mySpeedMph !== null ? mySpeedMph.toFixed(0) : '--'}
          </Text>
          <Text className="font-mono text-[11px] tracking-[2px] text-muted">
            MPH · YOUR SPEED
          </Text>
        </View>
        <View className="items-end gap-1 pb-1">
          <Text className="font-mono text-[20px] text-fog">
            {formatElapsed(elapsedMs)}
          </Text>
          <Text className="font-mono text-[11px] text-muted">
            {distanceMi.toFixed(2)} MI · AVG{' '}
            {avgMph !== null ? avgMph.toFixed(1) : '--'}
          </Text>
        </View>
      </View>

      <View className="relative">
        <RideMap
          key={activityKey}
          followCenter={mapCenter}
          myPos={myPos}
          riders={riders}
          routeLine={routeLine}
          trail={trail}
          isActive={isActive}
          onRecenter={() => { if (myPos) setCenter(myPos); }}
          onTileError={() => setTileError(true)}
        />

        {nav.status === 'idle' && routeLine.length > 1 ? (
          <View pointerEvents="box-none" className="absolute left-0 right-0 top-6 items-center">
            <Pressable
              className="flex-row items-center gap-1.5 rounded-full bg-accent px-3.5 py-2"
              onPress={() => void startNavigation()}
            >
              <Navigation size={13} color="#0A0C10" />
              <Text className="text-[12px] font-bold text-ink">Start navigation</Text>
            </Pressable>
          </View>
        ) : null}

        {nav.status === 'loading' ? (
          <View pointerEvents="none" className="absolute left-0 right-0 top-6 items-center">
            <View className="rounded-full border border-line bg-ink px-3.5 py-2">
              <Text className="font-mono text-[11px] text-muted">Getting directions...</Text>
            </View>
          </View>
        ) : null}

        {nav.status === 'error' ? (
          <View className="absolute left-6 right-6 top-6 flex-row items-center gap-2 rounded-xl border border-warn bg-ink p-3">
            <Pressable className="shrink flex-1" onPress={() => void startNavigation()}>
              <Text className="text-[12px] font-semibold text-warn">{nav.message}</Text>
              <Text className="text-[11px] text-muted">Tap to try again</Text>
            </Pressable>
            <Pressable onPress={() => setNav({ status: 'idle' })} hitSlop={8}>
              <X size={16} color="#8A93A6" />
            </Pressable>
          </View>
        ) : null}

        {nav.status === 'active' && navNext ? (
          <View className="absolute left-6 right-6 top-6 flex-row items-start gap-2.5 rounded-xl border border-line bg-ink/95 p-3">
            <Navigation size={20} color="#34D399" style={{ marginTop: 2 }} />
            <View className="shrink flex-1">
              <Text className="text-[17px] font-bold leading-5 text-fog">
                {navNext.instruction}
              </Text>
              <Text className="mt-0.5 font-mono text-[11px] text-muted" numberOfLines={1}>
                {nav.offRoute
                  ? 'Off route, rerouting...'
                  : nav.distToNextM !== null
                    ? `in ${formatNavDistance(nav.distToNextM)}`
                    : 'Starting...'}
                {navThen ? ` · Then: ${navThen.instruction}` : ''}
              </Text>
            </View>
            <Pressable onPress={() => setNav({ status: 'idle' })} hitSlop={8}>
              <X size={16} color="#8A93A6" />
            </Pressable>
          </View>
        ) : null}

        {nav.status === 'arrived' ? (
          <View className="absolute left-6 right-6 top-6 flex-row items-center gap-2.5 rounded-xl border border-accent bg-ink/95 p-3">
            <Navigation size={18} color="#34D399" />
            <Text className="shrink flex-1 text-[15px] font-bold text-fog">
              You have arrived
            </Text>
            <Pressable onPress={() => setNav({ status: 'idle' })} hitSlop={8}>
              <X size={16} color="#8A93A6" />
            </Pressable>
          </View>
        ) : null}
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerClassName="gap-2 px-4 py-3"
      >
        <View className="rounded-full border border-line bg-panel px-3 py-1.5">
          <Text className="font-mono text-[12px] text-fog">
            You · {mySpeedMph !== null ? `${mySpeedMph.toFixed(1)} mph` : '--'}
          </Text>
        </View>
        {riders.map((r) => (
          <View
            key={r.userId}
            className="rounded-full border border-line bg-panel px-3 py-1.5"
          >
            <Text className="font-mono text-[12px] text-fog">
              {r.name} · {r.speed !== null ? `${r.speed.toFixed(1)} mph` : '--'}
            </Text>
          </View>
        ))}
        {riders.length === 0 && (
          <Text className="py-1.5 font-mono text-[12px] text-muted">
            No rider fixes yet
          </Text>
        )}
      </ScrollView>

      {isActive && !shareLive ? (
        <View className="mx-4 mb-2 flex-row items-center justify-between rounded-xl border border-warn bg-panel px-3 py-2">
          <Text className="shrink font-mono text-[11px] leading-4 text-warn">
            Location sharing is off. The pack cannot see you.
          </Text>
          <Pressable
            onPress={() => void enableSharing()}
            disabled={shareBusy}
            className="ml-3 rounded-full bg-volt px-3 py-1.5"
          >
            <Text className="font-mono text-[11px] font-bold text-ink">
              {shareBusy ? 'TURNING ON' : 'TURN ON'}
            </Text>
          </Pressable>
        </View>
      ) : null}
      {gpsNote ? (
        <Text className="px-5 pb-1 font-mono text-[11px] leading-4 text-warn">
          {gpsNote}
        </Text>
      ) : null}
      {tileError ? (
        <Text className="px-5 pb-1 font-mono text-[11px] leading-4 text-warn">
          Map tiles failed to load. Check the connection and reload.
        </Text>
      ) : null}

      <Pressable
        className="mx-4 mb-4 flex-row items-center gap-3 rounded-2xl border border-line bg-panel p-3"
        onPress={() => onNavigate('music')}
      >
        {nowPlaying?.track?.artwork_url ? (
          <Image
            source={{ uri: nowPlaying.track.artwork_url }}
            className="h-11 w-11 rounded-lg"
          />
        ) : (
          <View className="h-11 w-11 items-center justify-center rounded-lg bg-panel2">
            <Music2 size={18} color="#8A93A6" />
          </View>
        )}
        <View className="flex-1 gap-0.5">
          <Text className="text-[14px] font-semibold text-fog" numberOfLines={1}>
            {nowPlaying?.track?.title ?? 'Nothing playing'}
          </Text>
          <Text className="text-[12px] text-muted" numberOfLines={1}>
            {nowPlaying
              ? `${nowPlaying.track?.artist ?? ''} · tap to change`
              : 'Tap to open Music'}
          </Text>
        </View>
        <Pressable
          className="h-12 w-12 items-center justify-center rounded-full bg-[#D4FF00]"
          onPress={(e) => {
            e.stopPropagation();
            void handleToggleMusic();
          }}
          disabled={!nowPlaying}
        >
          {effectivePlaying ? (
            <Pause size={20} color="#0A0C10" />
          ) : (
            <Play size={20} color="#0A0C10" />
          )}
        </Pressable>
      </Pressable>
    </View>
  );
}
