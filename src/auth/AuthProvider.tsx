/**
 * Authentication state for the whole app, backed by Supabase Auth.
 *
 * Flows covered:
 * - Email and password sign-up (username stored in user metadata and
 *   copied into public.profiles by ensureProfile on first session).
 * - Email and password sign-in, with session persistence and token
 *   auto-refresh handled by the client in supabaseClient.ts.
 * - Sign-out.
 *
 * When Supabase env vars are missing (isSupabaseConfigured is false),
 * the provider reports configured=false and the gate lets the app run
 * unauthenticated, which keeps Expo demos working without a backend.
 */
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { isSupabaseConfigured, supabase } from '../services/supabaseClient';
import { ensureProfile, fetchProfile } from '../services/profilesService';
import type { ProfileRow } from '../services/database.types';

interface AuthContextValue {
  configured: boolean;
  loading: boolean;
  session: Session | null;
  user: User | null;
  profile: ProfileRow | null;
  signUp: (
    email: string,
    password: string,
    username: string
  ) => Promise<void>;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function usernameSeedFor(user: User): string {
  const fromMeta = (user.user_metadata as { username?: string } | null)
    ?.username;
  if (fromMeta && fromMeta.trim()) return fromMeta.trim();
  const emailPrefix = user.email?.split('@')[0] ?? 'rider';
  return emailPrefix.replace(/[^a-zA-Z0-9_.-]/g, '') || 'rider';
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState<boolean>(isSupabaseConfigured);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<ProfileRow | null>(null);
  const ensuredForRef = useRef<string | null>(null);

  const syncProfile = useCallback(async (user: User | null) => {
    if (!user || !supabase) {
      setProfile(null);
      ensuredForRef.current = null;
      return;
    }
    try {
      if (ensuredForRef.current === user.id) {
        const existing = await fetchProfile(user.id);
        setProfile(existing);
        return;
      }
      const ensured = await ensureProfile(user.id, usernameSeedFor(user));
      ensuredForRef.current = user.id;
      setProfile(ensured);
    } catch (err) {
      console.warn('[Auth] profile sync failed:', err);
      setProfile(null);
    }
  }, []);

  useEffect(() => {
    if (!supabase) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    supabase.auth
      .getSession()
      .then(async ({ data }) => {
        if (cancelled) return;
        setSession(data.session);
        await syncProfile(data.session?.user ?? null);
        if (!cancelled) setLoading(false);
      })
      .catch(() => {
        if (!cancelled) setLoading(false);
      });
    const { data: subscription } = supabase.auth.onAuthStateChange(
      (event, nextSession) => {
        setSession(nextSession);
        if (event === 'SIGNED_OUT') {
          setProfile(null);
          ensuredForRef.current = null;
        }
        void syncProfile(nextSession?.user ?? null);
      }
    );
    return () => {
      cancelled = true;
      subscription.subscription.unsubscribe();
    };
  }, [syncProfile]);

  const signUp = useCallback(
    async (
      email: string,
      password: string,
      username: string
    ): Promise<void> => {
      if (!supabase) throw new Error('Supabase is not configured.');
      const { error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          data: { username: username.trim() },
        },
      });
      if (error) throw new Error(error.message);
    },
    []
  );

  const signIn = useCallback(async (email: string, password: string) => {
    if (!supabase) throw new Error('Supabase is not configured.');
    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error) throw new Error(error.message);
  }, []);

  const signOut = useCallback(async () => {
    if (!supabase) return;
    await supabase.auth.signOut();
  }, []);

  const refreshProfile = useCallback(async () => {
    await syncProfile(session?.user ?? null);
  }, [session, syncProfile]);

  const value = useMemo<AuthContextValue>(
    () => ({
      configured: isSupabaseConfigured,
      loading,
      session,
      user: session?.user ?? null,
      profile,
      signUp,
      signIn,
      signOut,
      refreshProfile,
    }),
    [loading, session, profile, signUp, signIn, signOut, refreshProfile]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
