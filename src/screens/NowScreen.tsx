/**
 * NOW — step 1 placeholder for the 4-tab shell.
 *
 * The real screen (step 4) renders a different UI per state; this
 * placeholder proves the shell can already derive which state the
 * user is in, from live data only:
 *
 * - Ride Mode / Lobby: an active session, by ride_sessions.status.
 * - Recap: membership dropped after being in a session, and that
 *   session fetched by id is completed/cancelled. Still open means
 *   the user left, so No Session instead.
 * - Invite Pending / No Session: no current session, decided by
 *   pending invites.
 *
 * Priority follows the NOW breakdown: Ride Mode > Lobby > Recap >
 * Invite Pending > No Session.
 */
import React, { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useAuth } from '../auth/AuthProvider';
import { useActiveSession } from '../session/ActiveSessionContext';
import { fetchMyInvites, fetchSession } from '../services/sessionsService';
import { isSupabaseConfigured } from '../services/supabaseClient';
import type { RideSessionRow } from '../services/database.types';
import type { ShellTab } from '../App';

type NowState = 'No Session' | 'Invite Pending' | 'Lobby' | 'Ride Mode' | 'Recap';

const ALL_STATES: NowState[] = ['Ride Mode', 'Lobby', 'Recap', 'Invite Pending', 'No Session'];

export default function NowScreen({ onNavigate }: { onNavigate: (tab: ShellTab) => void }) {
  const { user } = useAuth();
  const { activeSession, membershipLoading, membershipError } = useActiveSession();
  const [pendingInvites, setPendingInvites] = useState(0);
  const [recapSession, setRecapSession] = useState<RideSessionRow | null>(null);
  const [lastSeen, setLastSeen] = useState<{ sessionId: string; userId: string } | null>(null);

  // Remember the session (and account) we were last in, so the
  // just-ended case can be derived once membership drops.
  useEffect(() => {
    if (activeSession && user?.id) {
      setLastSeen({ sessionId: activeSession.session_id, userId: user.id });
      setRecapSession(null);
    }
  }, [activeSession, user?.id]);

  // No current session: pending invites decide Invite Pending vs No Session.
  useEffect(() => {
    if (activeSession || !user?.id || !isSupabaseConfigured) {
      setPendingInvites(0);
      return;
    }
    let cancelled = false;
    void fetchMyInvites(user.id)
      .then((invites) => {
        if (!cancelled) setPendingInvites(invites.length);
      })
      .catch(() => {
        if (!cancelled) setPendingInvites(0);
      });
    return () => {
      cancelled = true;
    };
  }, [activeSession, user?.id]);

  // Membership dropped after being in a session: fetch that session by
  // id. Ended (completed/cancelled) means Recap; still open means the
  // user left, so No Session. Scoped to the same account.
  useEffect(() => {
    if (activeSession || !lastSeen || lastSeen.userId !== user?.id || !isSupabaseConfigured) return;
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
  }, [activeSession, lastSeen, user?.id]);

  let state: NowState = 'No Session';
  if (activeSession) {
    if (activeSession.status === 'active' || activeSession.status === 'paused') state = 'Ride Mode';
    else if (activeSession.status === 'completed' || activeSession.status === 'cancelled') state = 'Recap';
    else state = 'Lobby';
  } else if (recapSession) {
    state = 'Recap';
  } else if (pendingInvites > 0) {
    state = 'Invite Pending';
  }

  const detail =
    state === 'Ride Mode'
      ? `${activeSession?.title ?? 'Untitled ride'}${activeSession?.status === 'paused' ? ' · paused' : ''}`
      : state === 'Lobby'
        ? `${activeSession?.title ?? 'Untitled ride'} · waiting to start`
        : state === 'Recap'
          ? `${recapSession?.title ?? activeSession?.title ?? 'Untitled ride'} · ended`
          : state === 'Invite Pending'
            ? `${pendingInvites} pending invite${pendingInvites === 1 ? '' : 's'}`
            : 'No current session — plan a ride or join one.';

  return (
    <View className="flex-1 bg-ink px-5 py-6">
      <Text className="font-mono text-[11px] tracking-[2px] text-muted">NOW</Text>
      {membershipLoading ? (
        <Text className="mt-4 text-[15px] text-fog">Checking your session…</Text>
      ) : membershipError ? (
        <View className="mt-4 rounded-2xl border border-line bg-panel p-5">
          <Text className="text-[15px] font-bold text-danger">Couldn’t load your session</Text>
          <Text className="mt-1 text-[13px] text-muted">{membershipError}</Text>
        </View>
      ) : (
        <>
          <Text className="mt-2 text-[28px] font-bold text-fog">{state}</Text>
          <Text className="mt-1 text-[15px] text-muted">{detail}</Text>
          <View className="mt-6 rounded-2xl border border-line bg-panel p-5">
            {ALL_STATES.map((s) => (
              <Text
                key={s}
                className={`py-1 text-[15px] ${s === state ? 'font-bold text-accent' : 'text-muted'}`}
              >
                {s === state ? '● ' : '○ '}
                {s}
              </Text>
            ))}
          </View>
          {state === 'No Session' && (
            <Pressable
              className="mt-6 items-center rounded-full bg-[#D4FF00] py-3.5"
              onPress={() => onNavigate('plan')}
            >
              <Text className="text-[15px] font-bold text-ink">Plan a ride</Text>
            </Pressable>
          )}
          {state === 'Recap' && (
            <Pressable
              className="mt-6 items-center rounded-full border border-line bg-panel2 py-3.5"
              onPress={() => {
                setRecapSession(null);
                setLastSeen(null);
              }}
            >
              <Text className="text-[15px] font-bold text-fog">Back to NOW</Text>
            </Pressable>
          )}
          <Text className="mt-6 text-[12px] text-muted">
            Placeholder — the real NOW screen lands in a later step.
          </Text>
        </>
      )}
    </View>
  );
}
