/**
 * The app's environment, read in exactly one place.
 *
 * Every value comes from the file named `.env` in the project root:
 * that name is the team rule, Expo inlines EXPO_PUBLIC_ variables
 * from it at bundle time, and scripts/check-env.mjs verifies the
 * file on `npm start` so a missing or misnamed file fails loudly
 * there instead of surfacing as a broken app. See .env.example for
 * the template.
 *
 * The reads must stay static `process.env.EXPO_PUBLIC_...` member
 * expressions. Metro's env inlining only replaces those exact
 * expressions, so never index process.env with a variable here.
 */
export const env = {
  supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL ?? '',
  supabaseAnonKey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '',
  appleMusicToken:
    process.env.EXPO_PUBLIC_APPLE_MUSICKIT_DEVELOPER_TOKEN ?? '',
  appleMusicTokenNative:
    process.env.EXPO_PUBLIC_APPLE_MUSICKIT_DEVELOPER_TOKEN_NATIVE ?? '',
};

/** The .env names of the variables the app cannot boot without. */
export const missingRequiredEnv: string[] = [
  ...(env.supabaseUrl ? [] : ['EXPO_PUBLIC_SUPABASE_URL']),
  ...(env.supabaseAnonKey ? [] : ['EXPO_PUBLIC_SUPABASE_ANON_KEY']),
];
