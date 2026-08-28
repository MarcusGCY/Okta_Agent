/**
 * Direct Okta API test — bypasses the MCP server entirely.
 * Obtains an access token via private key JWT, then calls /api/v1/users.
 *
 * Run with: node scripts/test-okta-direct.mjs
 */

import { readFileSync } from "node:fs";
import { createPrivateKey, createSign, randomUUID } from "node:crypto";
import { resolve } from "node:path";

// ── Load .env.local ──────────────────────────────────────────────────────────
const raw = readFileSync(resolve(process.cwd(), ".env.local"), "utf8");
const env = {};
for (const line of raw.split("\n")) {
  const t = line.trim();
  if (!t || t.startsWith("#")) continue;
  const eq = t.indexOf("=");
  if (eq === -1) continue;
  env[t.slice(0, eq).trim()] = t.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
}

const ORG_URL   = env.OKTA_ORG_URL?.replace(/\/$/, "");
const CLIENT_ID = env.OKTA_MCP_CLIENT_ID;
const KEY_ID    = env.OKTA_KEY_ID;
const SCOPES    = env.OKTA_SCOPES;
let   PRIV_KEY  = env.OKTA_PRIVATE_KEY;

if (!ORG_URL || !CLIENT_ID || !PRIV_KEY) {
  console.error("Missing OKTA_ORG_URL, OKTA_MCP_CLIENT_ID, or OKTA_PRIVATE_KEY in .env.local");
  process.exit(1);
}

console.log("Org URL  :", ORG_URL);
console.log("Client ID:", CLIENT_ID);
console.log("Key ID   :", KEY_ID || "(not set)");
console.log("Scopes   :", SCOPES);
console.log();

// ── Build signed JWT assertion ───────────────────────────────────────────────
// Private key might be a JWK JSON string or a PEM string
let privateKey;
try {
  const jwk = JSON.parse(PRIV_KEY);
  privateKey = createPrivateKey({ key: jwk, format: "jwk" });
  console.log("Key format: JWK");
} catch {
  // Not JSON — try PEM (handle escaped newlines)
  PRIV_KEY = PRIV_KEY.replace(/\\n/g, "\n");
  privateKey = createPrivateKey({ key: PRIV_KEY, format: "pem" });
  console.log("Key format: PEM");
}

function base64url(buf) {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

function makeJWT() {
  const now  = Math.floor(Date.now() / 1000);
  const header = { alg: "RS256", typ: "JWT", ...(KEY_ID ? { kid: KEY_ID } : {}) };
  const payload = {
    iss: CLIENT_ID,
    sub: CLIENT_ID,
    aud: `${ORG_URL}/oauth2/v1/token`,
    iat: now,
    exp: now + 300,
    jti: randomUUID(),
  };
  const h = base64url(Buffer.from(JSON.stringify(header)));
  const p = base64url(Buffer.from(JSON.stringify(payload)));
  const sign = createSign("RSA-SHA256");
  sign.update(`${h}.${p}`);
  const sig = sign.sign(privateKey);
  return `${h}.${p}.${base64url(sig)}`;
}

// ── Exchange JWT for access token ────────────────────────────────────────────
console.log("Requesting access token…");
const tokenUrl = `${ORG_URL}/oauth2/v1/token`;
const body = new URLSearchParams({
  grant_type:            "client_credentials",
  client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
  client_assertion:      makeJWT(),
  scope:                 SCOPES || "okta.users.read",
});

let tokenRes;
try {
  tokenRes = await fetch(tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body,
  });
} catch (err) {
  console.error("Network error reaching Okta:", err.message);
  process.exit(1);
}

const tokenData = await tokenRes.json();
if (!tokenRes.ok || !tokenData.access_token) {
  console.error(`Token request failed (${tokenRes.status}):`, JSON.stringify(tokenData, null, 2));
  process.exit(1);
}

const token = tokenData.access_token;
// Decode and show granted scopes from the token
const [, payloadB64] = token.split(".");
const tokenPayload   = JSON.parse(Buffer.from(payloadB64 + "==", "base64").toString());
console.log("✓ Token obtained");
console.log("  scp (granted scopes):", tokenPayload.scp ?? tokenPayload.scope ?? "(none in token)");
console.log();

// ── Call Okta API with multiple filters ──────────────────────────────────────
async function getUsers(label, params = {}) {
  const qs = new URLSearchParams({ limit: "25", ...params }).toString();
  const res = await fetch(`${ORG_URL}/api/v1/users?${qs}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
  });
  const data = await res.json();
  const users = Array.isArray(data) ? data : [];
  console.log(`\n── ${label} → ${res.status}  count=${users.length}`);
  if (!res.ok) {
    console.log("  Error:", data?.errorSummary ?? JSON.stringify(data));
  }
  for (const u of users.slice(0, 5)) {
    const p = u.profile ?? {};
    console.log(`  ${u.status?.padEnd(14)} ${p.login ?? u.id}  (${p.firstName ?? ""} ${p.lastName ?? ""})`);
  }
  return users;
}

// Default (excludes DEPROVISIONED)
await getUsers("No filter (default)");

// Each status
for (const status of ["ACTIVE", "STAGED", "PROVISIONED", "RECOVERY", "LOCKED_OUT", "PASSWORD_EXPIRED", "DEPROVISIONED"]) {
  await getUsers(`filter: status eq "${status}"`, { filter: `status eq "${status}"` });
}

// Anything with a login present
await getUsers('search: profile.login pr (any login exists)', { search: 'profile.login pr' });

// Groups endpoint — at least should show built-in Everyone group
console.log("\n── GET /api/v1/groups?limit=5");
const gr = await fetch(`${ORG_URL}/api/v1/groups?limit=5`, {
  headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
});
const groups = await gr.json();
console.log(`  ${gr.status}  count=${Array.isArray(groups) ? groups.length : "err"}`);
if (Array.isArray(groups)) {
  for (const g of groups) console.log(`  ${g.profile?.name}  members=${g.objectClass}`);
}
