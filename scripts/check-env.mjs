// Verifies the one env file this project uses: a file named exactly
// ".env" in the project root. That name is the team rule, so a
// missing or misnamed file (".env.local", "env.txt", values that
// only exist as shell exports) fails loudly here, at `npm start`,
// instead of surfacing later as a blank app or a dead Apple Music
// connect. Wired in as the prestart script in package.json.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const envPath = join(root, '.env');

const REQUIRED = ['EXPO_PUBLIC_SUPABASE_URL', 'EXPO_PUBLIC_SUPABASE_ANON_KEY'];
const MUSIC = ['EXPO_PUBLIC_APPLE_MUSICKIT_DEVELOPER_TOKEN'];

function fail(lines) {
  console.error('');
  for (const line of lines) console.error(line);
  console.error('');
  process.exit(1);
}

if (!existsSync(envPath)) {
  fail([
    '[env] No .env file found in the project root.',
    '[env] Copy .env.example to a file named exactly ".env", fill in the values, and start again.',
  ]);
}

const values = {};
for (const rawLine of readFileSync(envPath, 'utf8').split('\n')) {
  const line = rawLine.trim();
  if (!line || line.startsWith('#')) continue;
  const eq = line.indexOf('=');
  if (eq < 1) continue;
  const key = line.slice(0, eq).trim();
  let value = line.slice(eq + 1).trim();
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1);
  }
  values[key] = value;
}

const missing = REQUIRED.filter((key) => !values[key]);
if (missing.length > 0) {
  fail([
    `[env] .env is missing required values: ${missing.join(', ')}`,
    '[env] Fill them in (see .env.example) and start again.',
  ]);
}

for (const key of MUSIC) {
  if (!values[key]) {
    console.warn(
      `[env] Warning: ${key} is empty in .env, so Apple Music catalog search and web playback will stay off.`
    );
  }
}

console.log('[env] Found .env with the required values.');
