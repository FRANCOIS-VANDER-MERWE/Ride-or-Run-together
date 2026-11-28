#!/usr/bin/env node
// scripts/mint-apple-token.mjs
// Mints an ES256 Apple MusicKit Developer Token JWT from your Apple `.p8` private key
// and writes `EXPO_PUBLIC_APPLE_MUSICKIT_DEVELOPER_TOKEN` to `.env`.
//
// Usage:
//   npm run mint:apple-token -- --key /path/to/AuthKey_XXXXXXXXXX.p8 --team YOUR_TEAM_ID [--kid XXXXXXXXXX] [--origin http://localhost:8081]
//
// The --origin claim matters: for MusicKit on the Web, Apple locks web
// playback to the origins listed in the token. A token without an origin
// claim still works for Apple Music API calls (catalog search returns
// 200), but MusicKit JS will not queue or play anything with it. Pass
// every origin the web build is served from (comma separated, or repeat
// the flag).
//
// Native apps send no Origin header, so a token WITH an origin claim
// 401s on mobile even though it works on web. Mint a second token
// without --origin for native and write it to a different variable with
// --env-var, e.g.:
//   npm run mint:apple-token -- --env-var EXPO_PUBLIC_APPLE_MUSICKIT_DEVELOPER_TOKEN_NATIVE
// (no --origin). The app picks that variable on iOS/Android and keeps
// the origin-claimed token for web.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

function parseArgs(argv) {
  const out = {};
  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--key' || arg === '-k') out.keyPath = argv[++i];
    else if (arg === '--team' || arg === '-t') out.teamId = argv[++i];
    else if (arg === '--kid' || arg === '-i') out.keyId = argv[++i];
    else if (arg === '--days' || arg === '-d') out.days = Number(argv[++i]);
    else if (arg === '--env-var' || arg === '-e') out.envVar = argv[++i];
    else if (arg === '--origin' || arg === '-o') {
      out.origins = out.origins || [];
      for (const o of String(argv[++i]).split(',')) {
        const trimmed = o.trim();
        if (trimmed) out.origins.push(trimmed);
      }
    }
    else if (!arg.startsWith('-') && arg.endsWith('.p8')) out.keyPath = arg;
  }
  return out;
}

function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? Buffer.from(input) : Buffer.from(input, 'utf8');
  return buf
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function autoDiscoverP8File() {
  const searchDirs = [process.cwd(), path.join(os.homedir(), 'Downloads'), path.join(os.homedir(), 'Desktop')];
  for (const dir of searchDirs) {
    try {
      const files = fs.readdirSync(dir);
      const match = files.find((f) => f.endsWith('.p8') && f.startsWith('AuthKey_'));
      if (match) return path.join(dir, match);
      const anyP8 = files.find((f) => f.endsWith('.p8'));
      if (anyP8) return path.join(dir, anyP8);
    } catch {
      // ignore
    }
  }
  return null;
}

const args = parseArgs(process.argv);
const keyPath = args.keyPath || process.env.APPLE_P8_PATH || autoDiscoverP8File();

if (!keyPath || !fs.existsSync(keyPath)) {
  console.error('\n❌ Could not find your .p8 file.');
  console.error('Run:\n  npm run mint:apple-token -- --key /path/to/AuthKey_XXXXXXXXXX.p8 --team YOUR_10_CHAR_TEAM_ID\n');
  process.exit(1);
}

// Auto-extract 10-char Key ID from filename like `AuthKey_ABC1234567.p8`
const basename = path.basename(keyPath);
const kidMatch = basename.match(/AuthKey_([A-Z0-9]{10})\.p8/i);
const keyId = args.keyId || process.env.APPLE_KEY_ID || (kidMatch ? kidMatch[1] : null);
const teamId = args.teamId || process.env.APPLE_TEAM_ID;

if (!keyId) {
  console.error(`\n❌ Could not infer Key ID (kid) from filename "${basename}".`);
  console.error('Please pass --kid YOUR_10_CHAR_KEY_ID:\n  npm run mint:apple-token -- --key "' + keyPath + '" --kid XXXXXXXXXX --team YYYYYYYYYY\n');
  process.exit(1);
}

if (!teamId) {
  console.error(`\n✅ Found .p8 key: ${keyPath} (Key ID: ${keyId})`);
  console.error('❌ Missing your 10-character Apple Developer Team ID (--team).');
  console.error('Find your Team ID in the top-right of https://developer.apple.com/account (under Membership Details) and run:');
  console.error(`\n  npm run mint:apple-token -- --key "${keyPath}" --kid ${keyId} --team YOUR_TEAM_ID\n`);
  process.exit(1);
}

const privateKeyPem = fs.readFileSync(keyPath, 'utf8');
// Backdate iat by 120s so minor local clock skew never causes Apple to reject the token as "issued in the future"
const nowSec = Math.floor(Date.now() / 1000) - 120;
// Max allowed by Apple MusicKit is 6 months (180 days); default to 150 days
const validityDays = Math.min(179, Math.max(1, args.days || 150));
const expSec = nowSec + validityDays * 86400;

const header = {
  alg: 'ES256',
  kid: keyId,
  typ: 'JWT',
};

const payload = {
  iss: teamId,
  iat: nowSec,
  exp: expSec,
};

if (args.origins && args.origins.length > 0) {
  payload.origin = args.origins;
}

const signingInput = `${base64UrlEncode(JSON.stringify(header))}.${base64UrlEncode(JSON.stringify(payload))}`;

// ES256 JWT requires IEEE P1363 signature encoding (64-byte r||s), not ASN.1 DER
const signature = crypto.sign('sha256', Buffer.from(signingInput, 'utf8'), {
  key: privateKeyPem,
  dsaEncoding: 'ieee-p1363',
});

const jwt = `${signingInput}.${base64UrlEncode(signature)}`;

// Write or update `.env` in project root. --env-var picks which line the
// token goes to, so a second (native, no-origin) token never clobbers
// the web token.
const envVarName =
  args.envVar || 'EXPO_PUBLIC_APPLE_MUSICKIT_DEVELOPER_TOKEN';
const envPath = path.join(process.cwd(), '.env');
const examplePath = path.join(process.cwd(), '.env.example');
let envContent = '';

if (fs.existsSync(envPath)) {
  envContent = fs.readFileSync(envPath, 'utf8');
} else if (fs.existsSync(examplePath)) {
  envContent = fs.readFileSync(examplePath, 'utf8');
}

const envLine = `${envVarName}=${jwt}`;
if (envContent.includes(`${envVarName}=`)) {
  envContent = envContent.replace(
    new RegExp(`^${envVarName}=.*$`, 'm'),
    envLine
  );
} else {
  envContent = `${envContent.trimEnd()}\n${envLine}\n`;
}

fs.writeFileSync(envPath, envContent, 'utf8');

console.log('\n✅ Successfully minted Apple MusicKit ES256 Developer Token!');
console.log(`   • Key file : ${keyPath}`);
console.log(`   • Key ID   : ${keyId}`);
console.log(`   • Team ID  : ${teamId}`);
console.log(`   • Expires  : ${new Date(expSec * 1000).toISOString()} (${validityDays} days)`);
if (payload.origin) {
  console.log(`   • Origins  : ${payload.origin.join(', ')}`);
} else {
  console.log('   • WARNING  : no --origin claim. This token will work for Apple Music');
  console.log('                API calls, but MusicKit JS web playback will NOT queue');
  console.log('                songs with it. Re-run with --origin http://localhost:8081');
  console.log('                (plus your real domain when deployed).');
}
console.log(`   • Saved to : ${envPath} (${envVarName})\n`);
