/**
 * PLAN: saved routes, the route planner, and the create-session
 * wizard. Layout follows the group's PLAN mockups (SWE Group Meeting
 * doc, DOCS V2 tab); the wiring is all real: routes come from the
 * routes table, the planner is the existing RoutePlanner, and the
 * wizard ends in the same create_session call the Pack tab used,
 * with invites staged in step 3 and sent once the session exists.
 *
 * Views: home (route list), detail (one route), planner hosts (new,
 * edit, and from inside the wizard), and the 4-step wizard itself
 * (Route, Details, Who, Review). While the user already has a current
 * session the wizard stays closed: the database allows one current
 * session per user, so PLAN says so up front instead of failing at
 * the final step. Route planning and saving stay available either
 * way.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Image,
  Pressable,
  ScrollView,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import Svg, { Polyline } from 'react-native-svg';
import { useAuth } from '../auth/AuthProvider';
import { useActiveSession } from '../session/ActiveSessionContext';
import type { ShellTab } from '../App';
import RoutePlanner, { type PlannedRoute } from '../components/RoutePlanner';
import { tileUrl, TILE_ATTRIBUTION_LABEL } from '../components/mapTiles';
import {
  getVisibleTiles,
  project,
  type LatLng,
} from '../components/rideMapGeometry';
import {
  createRoute,
  deleteRoute,
  fetchRoute,
  fetchRoutes,
  normalizePoint,
  renameRoute,
  updateRoute,
} from '../services/rideDataService';
import { createSession, sendInvite } from '../services/sessionsService';
import { fetchFriends, type FriendWithProfile } from '../services/friendsService';
import type {
  RideSessionRow,
  RouteRow,
  SessionVisibility,
} from '../services/database.types';

type PlanView =
  | { kind: 'home' }
  | { kind: 'detail'; routeId: string }
  | { kind: 'plannerNew' }
  | { kind: 'plannerEdit'; route: RouteRow }
  | { kind: 'plannerWizard' }
  | { kind: 'wizard' };

const LIME = '#D4FF00';

function formatMi(m: number): string {
  return (m / 1609.34).toFixed(1);
}

function formatDuration(totalS: number): string {
  const mins = Math.round(totalS / 60);
  if (mins < 60) return `${mins} min`;
  return `${Math.floor(mins / 60)} hr ${mins % 60} min`;
}

function routeLatLngs(route: RouteRow): LatLng[] {
  return (route.path?.coordinates ?? []).map(([lng, lat]) => ({ lat, lng }));
}

function routeStart(route: RouteRow): LatLng | null {
  try {
    const p = normalizePoint(route.start_point);
    return { lat: p.coordinates[1], lng: p.coordinates[0] };
  } catch {
    const line = routeLatLngs(route);
    return line[0] ?? null;
  }
}

function routeEnd(route: RouteRow): LatLng | null {
  try {
    const p = normalizePoint(route.end_point);
    return { lat: p.coordinates[1], lng: p.coordinates[0] };
  } catch {
    const line = routeLatLngs(route);
    return line[line.length - 1] ?? null;
  }
}

function routeMeta(route: RouteRow): string {
  const parts = [`${formatMi(route.distance_m)} mi`];
  if (route.is_loop) parts.push('loop');
  if (route.est_duration_s) parts.push(`~${formatDuration(route.est_duration_s)}`);
  return parts.join(' · ');
}

/** Static map preview of a saved route: tiles plus the route line. */
function RoutePreview({
  coords,
  height = 190,
}: {
  coords: LatLng[];
  height?: number;
}) {
  const [size, setSize] = useState({ w: 0, h: height });
  const fitted = useMemo(() => {
    if (coords.length === 0 || size.w === 0) return null;
    const mid: LatLng = {
      lat:
        (Math.min(...coords.map((c) => c.lat)) +
          Math.max(...coords.map((c) => c.lat))) /
        2,
      lng:
        (Math.min(...coords.map((c) => c.lng)) +
          Math.max(...coords.map((c) => c.lng))) /
        2,
    };
    for (let z = 17; z >= 10; z--) {
      const pts = coords.map((c) => project(c, mid, size, z));
      const spanX = Math.max(...pts.map((p) => p.x)) - Math.min(...pts.map((p) => p.x));
      const spanY = Math.max(...pts.map((p) => p.y)) - Math.min(...pts.map((p) => p.y));
      if (spanX <= size.w - 32 && spanY <= size.h - 32) {
        return { center: mid, zoom: z };
      }
    }
    return { center: coords[0], zoom: 10 };
  }, [coords, size]);

  const tiles = fitted ? getVisibleTiles(fitted.center, size, fitted.zoom) : [];
  const points = fitted
    ? coords
        .map((c) => {
          const s = project(c, fitted.center, size, fitted.zoom);
          return `${s.x},${s.y}`;
        })
        .join(' ')
    : '';
  const startPt =
    fitted && coords.length > 0
      ? project(coords[0], fitted.center, size, fitted.zoom)
      : null;
  const endPt =
    fitted && coords.length > 1
      ? project(coords[coords.length - 1], fitted.center, size, fitted.zoom)
      : null;

  return (
    <View
      className="overflow-hidden rounded-2xl border border-line bg-panel"
      style={{ height }}
      onLayout={(e) =>
        setSize({ w: e.nativeEvent.layout.width, h: height })
      }
    >
      {tiles.map((t) => (
        <Image
          key={t.key}
          source={{ uri: tileUrl(fitted!.zoom, t.column, t.row) }}
          style={{
            position: 'absolute',
            left: t.left,
            top: t.top,
            width: 256,
            height: 256,
          }}
        />
      ))}
      {fitted && coords.length > 1 && (
        <Svg
          width={size.w}
          height={size.h}
          style={{ position: 'absolute', left: 0, top: 0 }}
        >
          <Polyline
            points={points}
            fill="none"
            stroke="#34D399"
            strokeWidth={4}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </Svg>
      )}
      {startPt && (
        <View
          className="absolute h-4 w-4 rounded-full border-2 border-white"
          style={{ left: startPt.x - 8, top: startPt.y - 8, backgroundColor: '#34D399' }}
        />
      )}
      {endPt && (
        <View
          className="absolute h-4 w-4 rounded-full border-2 border-white"
          style={{ left: endPt.x - 8, top: endPt.y - 8, backgroundColor: '#F87171' }}
        />
      )}
      <Text className="absolute bottom-1 right-2 font-mono text-[9px] text-black/60">
        {TILE_ATTRIBUTION_LABEL}
      </Text>
    </View>
  );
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

function Chip({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      className={`rounded-full border px-3 py-1.5 ${selected ? 'border-accent bg-accent' : 'border-line'}`}
      onPress={onPress}
    >
      <Text
        className={`text-[13px] font-bold ${selected ? 'text-ink' : 'text-fog'}`}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const STEP_LABELS = ['Route', 'Details', 'Who', 'Review'] as const;

export default function PlanScreen({
  onNavigate,
}: {
  onNavigate: (tab: ShellTab) => void;
}) {
  const { user } = useAuth();
  const myId = user?.id ?? null;
  const { activeSession, setActiveSession } = useActiveSession();
  const inSession =
    !!activeSession &&
    (activeSession.status === 'lobby' ||
      activeSession.status === 'active' ||
      activeSession.status === 'paused');

  const [view, setView] = useState<PlanView>({ kind: 'home' });
  const [routes, setRoutes] = useState<RouteRow[]>([]);
  const [routesLoading, setRoutesLoading] = useState(false);
  const [routesError, setRoutesError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const [detailRoute, setDetailRoute] = useState<RouteRow | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [renameText, setRenameText] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [detailBusy, setDetailBusy] = useState(false);
  const [detailActionError, setDetailActionError] = useState<string | null>(null);

  // Wizard draft. Kept here, not in a wizard sub-component, so leaving
  // to plan a route mid-wizard and coming back loses nothing.
  const [step, setStep] = useState(1);
  const [wizRoute, setWizRoute] = useState<RouteRow | null>(null);
  const [showPicker, setShowPicker] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [startDay, setStartDay] = useState<string | null>(null);
  const [startTime, setStartTime] = useState<string | null>(null);
  const [visibility, setVisibility] = useState<SessionVisibility>('friends');
  const [maxRiders, setMaxRiders] = useState(20);
  const [noDrop, setNoDrop] = useState(true);
  const [friends, setFriends] = useState<FriendWithProfile[]>([]);
  const [friendsError, setFriendsError] = useState<string | null>(null);
  const [inviteIds, setInviteIds] = useState<ReadonlySet<string>>(new Set());
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [created, setCreated] = useState<{
    session: RideSessionRow;
    invitesSent: number;
    invitesFailed: number;
  } | null>(null);

  const loadRoutes = useCallback(async () => {
    if (!myId) return;
    setRoutesLoading(true);
    setRoutesError(null);
    try {
      const all = await fetchRoutes();
      setRoutes(all.filter((r) => r.created_by === myId));
    } catch (err) {
      setRoutesError(
        err instanceof Error ? err.message : 'Could not load your routes.'
      );
    } finally {
      setRoutesLoading(false);
    }
  }, [myId]);

  useEffect(() => {
    if (view.kind === 'home') void loadRoutes();
  }, [view.kind, loadRoutes]);

  useEffect(() => {
    if (view.kind !== 'detail') return;
    let live = true;
    setDetailRoute(null);
    setDetailError(null);
    setRenaming(false);
    setConfirmDelete(false);
    setDetailActionError(null);
    void fetchRoute(view.routeId)
      .then((r) => {
        if (!live) return;
        if (r) setDetailRoute(r);
        else setDetailError('That route could not be found.');
      })
      .catch((err) => {
        if (live)
          setDetailError(
            err instanceof Error ? err.message : 'Could not load that route.'
          );
      });
    return () => {
      live = false;
    };
  }, [view]);

  useEffect(() => {
    if (view.kind !== 'wizard' || !myId) return;
    let live = true;
    void loadRoutes();
    void fetchFriends(myId)
      .then((f) => {
        if (live) setFriends(f);
      })
      .catch((err) => {
        if (live)
          setFriendsError(
            err instanceof Error ? err.message : 'Could not load your friends.'
          );
      });
    return () => {
      live = false;
    };
  }, [view.kind, myId, loadRoutes]);

  const dayOptions = useMemo(() => {
    const now = new Date();
    const at = (addDays: number) => {
      const d = new Date(now);
      d.setDate(now.getDate() + addDays);
      return d;
    };
    const daysToSaturday = (6 - now.getDay() + 7) % 7 || 7;
    return [
      { key: 'today', label: 'Today', date: at(0) },
      { key: 'tomorrow', label: 'Tomorrow', date: at(1) },
      {
        key: 'saturday',
        label: at(daysToSaturday).toLocaleDateString(undefined, {
          weekday: 'short',
        }),
        date: at(daysToSaturday),
      },
    ];
  }, []);
  const timeOptions = ['07:00', '08:00', '09:00', '12:00', '17:00', '18:00'];

  const scheduledStart = useMemo(() => {
    if (!startDay || !startTime) return null;
    const opt = dayOptions.find((d) => d.key === startDay);
    if (!opt) return null;
    const [hh, mm] = startTime.split(':').map(Number);
    const d = new Date(opt.date);
    d.setHours(hh, mm, 0, 0);
    return d;
  }, [startDay, startTime, dayOptions]);

  const openWizard = (route: RouteRow | null) => {
    setWizRoute(route);
    setStep(1);
    setShowPicker(!route);
    setCreated(null);
    setCreateError(null);
    setView({ kind: 'wizard' });
  };

  const resetWizard = () => {
    setStep(1);
    setWizRoute(null);
    setShowPicker(false);
    setTitle('');
    setDescription('');
    setStartDay(null);
    setStartTime(null);
    setVisibility('friends');
    setMaxRiders(20);
    setNoDrop(true);
    setInviteIds(new Set());
    setCreated(null);
    setCreateError(null);
  };

  const savePlannedRoute = async (planned: PlannedRoute): Promise<RouteRow> => {
    if (!myId) throw new Error('You are signed out.');
    return createRoute(myId, {
      name: planned.name,
      coords: planned.coords,
      distanceM: planned.distanceM,
      estDurationS: planned.estDurationS,
      isLoop: planned.isLoop,
    });
  };

  const friendIdOf = (f: FriendWithProfile): string =>
    f.friend?.user_id ??
    (f.friendship.user_a_id === myId
      ? f.friendship.user_b_id
      : f.friendship.user_a_id);

  const toggleInvite = (id: string) => {
    setInviteIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleCreate = async () => {
    if (!myId || creating) return;
    if (!title.trim()) {
      setCreateError('Give the session a title first (step 2).');
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      const meetup = wizRoute ? routeStart(wizRoute) : null;
      const session = await createSession(myId, {
        title: title.trim(),
        description: description.trim() || undefined,
        routeId: wizRoute?.route_id ?? undefined,
        visibility,
        maxParticipants: maxRiders,
        meetup: meetup ?? undefined,
        isNoDrop: noDrop,
        scheduledStart: scheduledStart?.toISOString(),
      });
      let sent = 0;
      let failed = 0;
      for (const id of inviteIds) {
        try {
          await sendInvite(session.session_id, myId, id);
          sent += 1;
        } catch {
          failed += 1;
        }
      }
      setActiveSession(session);
      setCreated({ session, invitesSent: sent, invitesFailed: failed });
    } catch (err) {
      setCreateError(
        err instanceof Error ? err.message : 'Could not create the session.'
      );
    } finally {
      setCreating(false);
    }
  };

  const renderHome = () => (
    <>
      <View className="h-8 flex-row items-center justify-between">
        <Text className="font-mono text-[16px] tracking-[2px] text-muted">PLAN · SAVED ROUTES</Text>
      </View>

      {inSession && (
        <View className="gap-1 rounded-2xl border border-warn bg-panel p-4">
          <Text className="text-[15px] font-bold text-warn">
            You are already in a session
          </Text>
          <Text className="text-[13px] leading-5 text-muted">
            {activeSession?.title ?? 'Untitled ride'} is your current session,
            and you can only have one at a time. Leave it from the NOW tab
            before creating another. You can still plan and save routes here.
          </Text>
        </View>
      )}
      {note && (
        <Text className="rounded-xl border border-line bg-panel px-3 py-2 text-[13px] text-accent">
          {note}
        </Text>
      )}
      {routesError && (
        <View className="gap-2 rounded-2xl border border-line bg-panel p-4">
          <Text className="text-[14px] font-bold text-danger">
            Could not load your routes
          </Text>
          <Text className="text-[13px] text-muted">{routesError}</Text>
          <GhostButton label="Try again" onPress={() => void loadRoutes()} />
        </View>
      )}

      {!routesError && routes.length === 0 && !routesLoading ? (
        <View className="gap-2 rounded-2xl border border-line bg-panel p-5">
          <Text className="font-mono text-[11px] tracking-[2px] text-accent">
            NO SAVED ROUTES YET
          </Text>
          <Text className="text-[22px] font-bold leading-7 text-fog">
            Plan your first route, then build a ride on it.
          </Text>
          <Text className="text-[14px] leading-5 text-muted">
            Routes save with their name, path, distance, and estimated time,
            so you can reuse them instead of planning from scratch.
          </Text>
        </View>
      ) : (
        <View className="gap-2">
          <Text className="font-mono text-[11px] tracking-[2px] text-accent">
            YOUR ROUTES · {routes.length}
          </Text>
          <Text className="text-[13px] text-muted">
            Tap a route to open it, or use it to start a session.
          </Text>
          {routes.map((r) => (
            <Pressable
              key={r.route_id}
              className="flex-row items-center justify-between rounded-2xl border border-line bg-panel px-4 py-3.5"
              onPress={() => setView({ kind: 'detail', routeId: r.route_id })}
            >
              <View className="shrink gap-0.5">
                <Text className="text-[16px] font-bold text-fog">{r.name}</Text>
                <Text className="text-[13px] text-muted">{routeMeta(r)}</Text>
              </View>
              {!inSession && (
                <Pressable
                  className="rounded-full border border-line px-3 py-1.5"
                  onPress={(e) => {
                    e.stopPropagation();
                    openWizard(r);
                  }}
                >
                  <Text className="text-[13px] font-bold text-accent">
                    Use →
                  </Text>
                </Pressable>
              )}
            </Pressable>
          ))}
        </View>
      )}
      {routesLoading && (
        <Text className="text-[13px] text-muted">Loading your routes...</Text>
      )}

      <LimeButton
        label="+ Plan a New Route"
        onPress={() => {
          setNote(null);
          setView({ kind: 'plannerNew' });
        }}
      />

      <View className="gap-2.5 rounded-2xl border border-line bg-panel p-5">
        <Text className="font-mono text-[11px] tracking-[2px] text-muted">
          HOW PLANNING WORKS
        </Text>
        {STEP_LABELS.map((label, i) => (
          <View key={label} className="flex-row items-center gap-3">
            <View
              className="h-6 w-6 items-center justify-center rounded-full"
              style={{ backgroundColor: i === 0 ? LIME : '#232936' }}
            >
              <Text
                className={`text-[12px] font-bold ${i === 0 ? 'text-ink' : 'text-muted'}`}
              >
                {i + 1}
              </Text>
            </View>
            <Text className="text-[14px] text-muted">
              <Text className="font-bold text-fog">{label}</Text>
              {i === 0 && ' — pick saved or plan new'}
              {i === 1 && ' — title, meetup, start'}
              {i === 2 && ' — visibility, invites'}
              {i === 3 && ' — check it, then create'}
            </Text>
          </View>
        ))}
      </View>
    </>
  );

  const renderDetail = () => {
    if (detailError) {
      return (
        <>
          <Kicker>PLAN · ROUTE DETAIL</Kicker>
          <Text className="text-[15px] font-bold text-danger">{detailError}</Text>
          <GhostButton
            label="← Back to routes"
            onPress={() => setView({ kind: 'home' })}
          />
        </>
      );
    }
    if (!detailRoute) {
      return <Text className="text-[14px] text-muted">Loading route...</Text>;
    }
    const r = detailRoute;
    const coords = routeLatLngs(r);
    return (
      <>
        <Pressable onPress={() => setView({ kind: 'home' })}>
          <Text className="text-[14px] font-bold text-accent">
            ← Saved routes
          </Text>
        </Pressable>
        <RoutePreview coords={coords} />
        <View className="gap-1">
          <Text className="font-mono text-[11px] tracking-[2px] text-accent">
            {r.name.toUpperCase()}
          </Text>
          <Text className="text-[24px] font-bold text-fog">
            {formatMi(r.distance_m)} mi{r.is_loop ? ' · loop' : ''}
          </Text>
          <Text className="text-[13px] text-muted">
            {r.est_duration_s
              ? `~${formatDuration(r.est_duration_s)} est · `
              : ''}
            ridden {r.times_ridden} {r.times_ridden === 1 ? 'time' : 'times'}
          </Text>
        </View>

        {detailActionError && (
          <Text className="rounded-xl border border-line bg-panel px-3 py-2 text-[13px] text-danger">
            {detailActionError}
          </Text>
        )}

        {inSession ? (
          <Text className="rounded-xl border border-warn bg-panel px-3 py-2 text-[13px] leading-5 text-warn">
            You are already in a session, so this route cannot start a new
            one. Leave your current session from the NOW tab first.
          </Text>
        ) : (
          <LimeButton
            label="Use This Route →"
            onPress={() => openWizard(r)}
            disabled={detailBusy}
          />
        )}
        <GhostButton
          label="Edit Route"
          disabled={detailBusy}
          onPress={() => setView({ kind: 'plannerEdit', route: r })}
        />
        {renaming ? (
          <View className="gap-2">
            <TextInput
              className="rounded-[10px] border border-line bg-panel px-3 py-2.5 text-[15px] text-fog"
              value={renameText}
              onChangeText={setRenameText}
              placeholder="Route name"
              placeholderTextColor="#8A93A6"
              autoFocus
            />
            <View className="flex-row gap-2">
              <View className="flex-1">
                <GhostButton
                  label="Save name"
                  disabled={detailBusy || !renameText.trim()}
                  onPress={() => {
                    void (async () => {
                      setDetailBusy(true);
                      setDetailActionError(null);
                      try {
                        await renameRoute(r.route_id, renameText.trim());
                        setDetailRoute({ ...r, name: renameText.trim() });
                        setRenaming(false);
                        setNote(`Renamed to ${renameText.trim()}.`);
                      } catch (err) {
                        setDetailActionError(
                          err instanceof Error
                            ? err.message
                            : 'Could not rename the route.'
                        );
                      } finally {
                        setDetailBusy(false);
                      }
                    })();
                  }}
                />
              </View>
              <View className="flex-1">
                <GhostButton
                  label="Cancel"
                  disabled={detailBusy}
                  onPress={() => setRenaming(false)}
                />
              </View>
            </View>
          </View>
        ) : (
          <View className="flex-row gap-2">
            <View className="flex-1">
              <GhostButton
                label="Rename"
                disabled={detailBusy}
                onPress={() => {
                  setRenameText(r.name);
                  setRenaming(true);
                }}
              />
            </View>
            <View className="flex-1">
              <GhostButton
                label="Delete"
                danger
                disabled={detailBusy}
                onPress={() => setConfirmDelete(true)}
              />
            </View>
          </View>
        )}
        {confirmDelete && (
          <View className="gap-2 rounded-2xl border border-danger bg-panel p-4">
            <Text className="text-[15px] font-bold text-fog">
              Delete {r.name}?
            </Text>
            <Text className="text-[13px] leading-5 text-muted">
              It disappears from your saved routes. Sessions that already
              used it keep their history.
            </Text>
            <View className="flex-row gap-2">
              <View className="flex-1">
                <GhostButton
                  label="Delete it"
                  danger
                  disabled={detailBusy}
                  onPress={() => {
                    void (async () => {
                      setDetailBusy(true);
                      setDetailActionError(null);
                      try {
                        await deleteRoute(r.route_id);
                        setNote(`Deleted ${r.name}.`);
                        setView({ kind: 'home' });
                      } catch (err) {
                        setDetailActionError(
                          err instanceof Error
                            ? err.message
                            : 'Could not delete the route.'
                        );
                        setConfirmDelete(false);
                      } finally {
                        setDetailBusy(false);
                      }
                    })();
                  }}
                />
              </View>
              <View className="flex-1">
                <GhostButton
                  label="Keep it"
                  disabled={detailBusy}
                  onPress={() => setConfirmDelete(false)}
                />
              </View>
            </View>
          </View>
        )}
      </>
    );
  };

  const renderPlannerNew = () => (
    <>
      <Kicker>PLAN A ROUTE · A → B</Kicker>
      <Text className="text-[24px] font-bold text-fog">New route</Text>
      <RoutePlanner
        saveLabel="Save Route"
        onCancel={() => setView({ kind: 'home' })}
        onSave={async (planned) => {
          const saved = await savePlannedRoute(planned);
          setNote(`Saved ${saved.name}.`);
          setView({ kind: 'home' });
        }}
        onSaveAndCreateSession={async (planned) => {
          const saved = await savePlannedRoute(planned);
          openWizard(saved);
        }}
      />
    </>
  );

  const renderPlannerEdit = (route: RouteRow) => {
    const start = routeStart(route);
    const end = routeEnd(route);
    return (
      <>
        <Kicker>PLAN · EDIT ROUTE</Kicker>
        <Text className="text-[24px] font-bold text-fog">{route.name}</Text>
        <Text className="text-[13px] leading-5 text-muted">
          The planner starts from this route's start and end points. Adjust
          the points, and saving replaces the saved path.
        </Text>
        <RoutePlanner
          saveLabel="Save changes"
          initial={{
            name: route.name,
            start: start ? { lat: start.lat, lng: start.lng } : null,
            end: end ? { lat: end.lat, lng: end.lng } : null,
          }}
          onCancel={() => setView({ kind: 'detail', routeId: route.route_id })}
          onSave={async (planned) => {
            if (!myId) throw new Error('You are signed out.');
            const updated = await updateRoute(route.route_id, {
              name: planned.name,
              coords: planned.coords,
              distanceM: planned.distanceM,
              estDurationS: planned.estDurationS,
              isLoop: planned.isLoop,
            });
            setNote(`Saved changes to ${updated.name}.`);
            setView({ kind: 'detail', routeId: route.route_id });
          }}
        />
      </>
    );
  };

  const renderPlannerWizard = () => (
    <>
      <Kicker>CREATE · STEP 1 OF 4 — ROUTE</Kicker>
      <Text className="text-[24px] font-bold text-fog">Plan the route</Text>
      <RoutePlanner
        saveLabel="Save Route"
        onCancel={() => setView({ kind: 'wizard' })}
        onSave={async (planned) => {
          const saved = await savePlannedRoute(planned);
          setWizRoute(saved);
          setShowPicker(false);
          setView({ kind: 'wizard' });
        }}
        onSaveAndCreateSession={async (planned) => {
          const saved = await savePlannedRoute(planned);
          setWizRoute(saved);
          setShowPicker(false);
          setView({ kind: 'wizard' });
        }}
      />
    </>
  );

  const stepSummary = (n: number): string => {
    if (n === 1)
      return wizRoute
        ? `${wizRoute.name}, ${formatMi(wizRoute.distance_m)} mi`
        : 'No route';
    if (n === 2)
      return title.trim()
        ? `${title.trim()}${wizRoute ? ', meetup at route start' : ''}`
        : 'Not set yet';
    return `${visibility} · max ${maxRiders} · no-drop ${noDrop ? 'ON' : 'OFF'}`;
  };

  const renderStepHeader = () => (
    <View className="gap-2">
      {STEP_LABELS.map((label, i) => {
        const n = i + 1;
        if (n < step) {
          return (
            <View key={label} className="flex-row items-center gap-2.5">
              <View className="h-6 w-6 items-center justify-center rounded-full border border-accent">
                <Text className="text-[12px] font-bold text-accent">✓</Text>
              </View>
              <Text className="text-[15px] text-muted">
                <Text className="font-bold text-fog">{label}</Text>
                {` — ${stepSummary(n)}`}
              </Text>
            </View>
          );
        }
        if (n === step) {
          return (
            <View key={label} className="flex-row items-center gap-2.5">
              <View
                className="h-6 w-6 items-center justify-center rounded-full"
                style={{ backgroundColor: LIME }}
              >
                <Text className="text-[12px] font-bold text-ink">{n}</Text>
              </View>
              <Text className="text-[17px] font-bold text-fog">{label}</Text>
            </View>
          );
        }
        return (
          <View key={label} className="flex-row items-center gap-2.5">
            <View className="h-6 w-6 items-center justify-center rounded-full bg-panel2">
              <Text className="text-[12px] font-bold text-muted">{n}</Text>
            </View>
            <Text className="text-[15px] text-muted">{label}</Text>
          </View>
        );
      })}
    </View>
  );

  const renderStep1 = () => (
    <View className="gap-3">
      {wizRoute && !showPicker ? (
        <View className="gap-2 rounded-2xl border border-line bg-panel p-4">
          <Text className="font-mono text-[11px] tracking-[2px] text-accent">
            ROUTE — SET FOR THIS SESSION
          </Text>
          <Text className="text-[18px] font-bold text-fog">{wizRoute.name}</Text>
          <Text className="text-[13px] text-muted">{routeMeta(wizRoute)}</Text>
          <Text className="text-[13px] leading-5 text-muted">
            Step 1 is answered. You can still change your mind below.
          </Text>
        </View>
      ) : (
        <View className="gap-2">
          <Text className="font-mono text-[11px] tracking-[2px] text-accent">
            PICK A SAVED ROUTE
          </Text>
          {routes.length === 0 ? (
            <Text className="text-[13px] leading-5 text-muted">
              No saved routes yet. Plan one below, or continue without a
              route and add one later.
            </Text>
          ) : (
            routes.map((r) => (
              <Pressable
                key={r.route_id}
                className={`flex-row items-center justify-between rounded-2xl border px-4 py-3 ${wizRoute?.route_id === r.route_id ? 'border-accent bg-panel' : 'border-line bg-panel'}`}
                onPress={() => {
                  setWizRoute(r);
                  setShowPicker(false);
                }}
              >
                <View className="shrink gap-0.5">
                  <Text className="text-[15px] font-bold text-fog">{r.name}</Text>
                  <Text className="text-[12px] text-muted">{routeMeta(r)}</Text>
                </View>
                {wizRoute?.route_id === r.route_id && (
                  <Text className="text-[15px] font-bold text-accent">✓</Text>
                )}
              </Pressable>
            ))
          )}
        </View>
      )}
      <GhostButton
        label="Plan a new route"
        onPress={() => setView({ kind: 'plannerWizard' })}
      />
      {wizRoute && !showPicker && (
        <GhostButton
          label="Pick a different saved route"
          onPress={() => setShowPicker(true)}
        />
      )}
      {wizRoute && (
        <Pressable
          className="items-center py-1"
          onPress={() => {
            setWizRoute(null);
            setStep(2);
          }}
        >
          <Text className="text-[14px] font-bold text-muted">
            Continue without a route
          </Text>
        </Pressable>
      )}
    </View>
  );

  const renderStep2 = () => (
    <View className="gap-3 rounded-2xl border border-line bg-panel p-4">
      <Text className="font-mono text-[11px] tracking-[2px] text-accent">
        TITLE *
      </Text>
      <TextInput
        className="rounded-[10px] border border-line bg-ink px-3 py-2.5 text-[15px] text-fog"
        value={title}
        onChangeText={setTitle}
        placeholder="Morning Loop"
        placeholderTextColor="#8A93A6"
      />
      {!title.trim() && (
        <Text className="text-[12px] text-warn">
          A title is required to continue.
        </Text>
      )}
      <Text className="font-mono text-[11px] tracking-[2px] text-accent">
        DESCRIPTION
      </Text>
      <TextInput
        className="rounded-[10px] border border-line bg-ink px-3 py-2.5 text-[15px] text-fog"
        value={description}
        onChangeText={setDescription}
        placeholder="Easy Saturday spin, coffee after..."
        placeholderTextColor="#8A93A6"
      />
      <Text className="font-mono text-[11px] tracking-[2px] text-accent">
        MEETUP
      </Text>
      <Text className="text-[14px] text-fog">
        {wizRoute
          ? 'Route start (from your route)'
          : 'Not set — pick a route in step 1 to meet at its start'}
      </Text>
      <Text className="font-mono text-[11px] tracking-[2px] text-accent">
        STARTS
      </Text>
      <View className="flex-row flex-wrap gap-2">
        {dayOptions.map((d) => (
          <Chip
            key={d.key}
            label={d.label}
            selected={startDay === d.key}
            onPress={() => setStartDay(startDay === d.key ? null : d.key)}
          />
        ))}
      </View>
      <View className="flex-row flex-wrap gap-2">
        {timeOptions.map((t) => (
          <Chip
            key={t}
            label={t}
            selected={startTime === t}
            onPress={() => setStartTime(startTime === t ? null : t)}
          />
        ))}
      </View>
      <Text className="text-[12px] leading-5 text-muted">
        {scheduledStart
          ? `Starts ${scheduledStart.toLocaleDateString(undefined, { weekday: 'short' })} ${startTime}.`
          : startDay || startTime
            ? 'Pick both a day and a time, or clear both for no set start.'
            : 'No set start — the ride begins when the host starts it.'}
      </Text>
    </View>
  );

  const renderStep3 = () => (
    <View className="gap-3">
      <View className="gap-3 rounded-2xl border border-line bg-panel p-4">
        <Text className="font-mono text-[11px] tracking-[2px] text-accent">
          VISIBILITY
        </Text>
        <View className="flex-row flex-wrap gap-2">
          {(['friends', 'private', 'public'] as SessionVisibility[]).map(
            (v) => (
              <Chip
                key={v}
                label={v}
                selected={visibility === v}
                onPress={() => setVisibility(v)}
              />
            )
          )}
        </View>
        <View className="flex-row items-center justify-between">
          <Text className="text-[14px] font-bold text-fog">Max riders</Text>
          <View className="flex-row items-center gap-3">
            <Pressable
              className="h-8 w-8 items-center justify-center rounded-full border border-line"
              onPress={() => setMaxRiders((m) => Math.max(2, m - 1))}
            >
              <Text className="text-[15px] font-bold text-fog">−</Text>
            </Pressable>
            <Text className="text-[15px] font-bold text-fog">{maxRiders}</Text>
            <Pressable
              className="h-8 w-8 items-center justify-center rounded-full border border-line"
              onPress={() => setMaxRiders((m) => Math.min(50, m + 1))}
            >
              <Text className="text-[15px] font-bold text-fog">+</Text>
            </Pressable>
          </View>
        </View>
        <View className="flex-row items-center justify-between">
          <View className="shrink pr-3">
            <Text className="text-[14px] font-bold text-fog">No-drop</Text>
            <Text className="text-[12px] leading-4 text-muted">
              The group waits for everyone at turns and stops.
            </Text>
          </View>
          <Switch
            value={noDrop}
            onValueChange={setNoDrop}
            accessibilityLabel="No-drop ride"
          />
        </View>
      </View>

      <View className="gap-2.5 rounded-2xl border border-line bg-panel p-4">
        <Text className="font-mono text-[11px] tracking-[2px] text-accent">
          INVITE NOW — SENT WHEN YOU CREATE
        </Text>
        {friendsError ? (
          <Text className="text-[13px] text-danger">{friendsError}</Text>
        ) : friends.length === 0 ? (
          <Text className="text-[13px] leading-5 text-muted">
            No friends to invite yet. Add friends in the CREW tab; you can
            also invite people later from the session itself.
          </Text>
        ) : (
          <View className="flex-row flex-wrap gap-2">
            {friends.map((f) => {
              const id = friendIdOf(f);
              const selected = inviteIds.has(id);
              return (
                <Pressable
                  key={id}
                  className={`rounded-full border px-3 py-1.5 ${selected ? 'border-accent bg-panel2' : 'border-line'}`}
                  onPress={() => toggleInvite(id)}
                >
                  <Text
                    className={`text-[13px] font-bold ${selected ? 'text-accent' : 'text-muted'}`}
                  >
                    {selected ? '☑' : '☐'} @{f.friend?.username ?? 'rider'}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        )}
        <Text className="text-[12px] leading-5 text-muted">
          Invites are staged here and sent the moment the session exists.
        </Text>
      </View>
    </View>
  );

  const renderStep4 = () => {
    if (created) {
      return (
        <View className="gap-3 rounded-2xl border border-accent bg-panel p-5">
          <Text className="text-[20px] font-bold text-fog">Session created</Text>
          <Text className="text-[14px] leading-5 text-muted">
            {created.session.title} is live in your NOW tab as a lobby.
            {created.invitesSent > 0
              ? ` Invites sent to ${created.invitesSent} ${created.invitesSent === 1 ? 'friend' : 'friends'}.`
              : ''}
          </Text>
          {created.invitesFailed > 0 && (
            <Text className="text-[13px] leading-5 text-warn">
              {created.invitesFailed}{' '}
              {created.invitesFailed === 1 ? 'invite' : 'invites'} could not be
              sent. You can invite again from the session.
            </Text>
          )}
          <LimeButton
            label="Go to your lobby →"
            onPress={() => {
              resetWizard();
              setView({ kind: 'home' });
              onNavigate('now');
            }}
          />
        </View>
      );
    }
    return (
      <View className="gap-3">
        <View className="gap-2.5 rounded-2xl border border-line bg-panel p-4">
          <Text className="font-mono text-[11px] tracking-[2px] text-accent">
            REVIEW
          </Text>
          {[
            ['Session', title.trim() || 'Untitled'],
            ['Route', wizRoute ? `${wizRoute.name} · ${formatMi(wizRoute.distance_m)} mi` : 'No route'],
            [
              'Starts',
              scheduledStart
                ? `${scheduledStart.toLocaleDateString(undefined, { weekday: 'short' })} ${startTime}`
                : 'When the host starts it',
            ],
            ['Visibility', visibility],
            ['Max riders', `${maxRiders}`],
            ['No-drop', noDrop ? 'ON' : 'OFF'],
          ].map(([k, v]) => (
            <View key={k} className="flex-row items-center justify-between">
              <Text className="text-[14px] text-muted">{k}</Text>
              <Text className="text-[14px] font-bold text-fog">{v}</Text>
            </View>
          ))}
          {friends.length > 0 && (
            <View className="flex-row flex-wrap gap-2 pt-1">
              {friends.map((f) => {
                const id = friendIdOf(f);
                const selected = inviteIds.has(id);
                return (
                  <View
                    key={id}
                    className={`rounded-full border px-3 py-1 ${selected ? 'border-accent' : 'border-line'}`}
                  >
                    <Text
                      className={`text-[12px] font-bold ${selected ? 'text-accent' : 'text-muted'}`}
                    >
                      {selected ? '✓' : '○'} @{f.friend?.username ?? 'rider'}
                    </Text>
                  </View>
                );
              })}
            </View>
          )}
          <Text className="text-[12px] leading-5 text-muted">
            One call creates the session, your host row, and the shared
            playback state. Then NOW flips to your lobby.
          </Text>
        </View>
        {createError && (
          <Text className="rounded-xl border border-line bg-panel px-3 py-2 text-[13px] text-danger">
            {createError}
          </Text>
        )}
        <LimeButton
          label={creating ? 'Creating...' : 'Create Session'}
          onPress={() => void handleCreate()}
          disabled={creating}
        />
      </View>
    );
  };

  const renderWizard = () => (
    <>
      <Kicker>
        {`CREATE · STEP ${step} OF 4 — ${STEP_LABELS[step - 1].toUpperCase()}`}
      </Kicker>
      {renderStepHeader()}
      {step === 1 && renderStep1()}
      {step === 2 && renderStep2()}
      {step === 3 && renderStep3()}
      {step === 4 && renderStep4()}
      {!created && (
        <View className="flex-row items-center gap-3">
          <Pressable
            className="py-2 pr-2"
            onPress={() => {
              if (step === 1) setView({ kind: 'home' });
              else setStep(step - 1);
            }}
          >
            <Text className="text-[15px] font-bold text-muted">‹ Back</Text>
          </Pressable>
          {step < 4 && (
            <View className="flex-1">
              <LimeButton
                label="Continue"
                disabled={step === 2 && !title.trim()}
                onPress={() => setStep(step + 1)}
              />
            </View>
          )}
        </View>
      )}
    </>
  );

  return (
    <ScrollView className="flex-1 bg-ink">
      <View className="gap-4 px-4 py-4">
        {view.kind === 'home' && renderHome()}
        {view.kind === 'detail' && renderDetail()}
        {view.kind === 'plannerNew' && renderPlannerNew()}
        {view.kind === 'plannerEdit' && renderPlannerEdit(view.route)}
        {view.kind === 'plannerWizard' && renderPlannerWizard()}
        {view.kind === 'wizard' && renderWizard()}
      </View>
    </ScrollView>
  );
}
