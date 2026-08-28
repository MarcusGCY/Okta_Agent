#!/usr/bin/env node
/**
 * Okta Agent — Interactive setup wizard
 *
 * Asks for an Okta API token, then automatically:
 *   • Creates the OIDC Web Application  (for user sign-in)
 *   • Creates the API Services Application  (for the MCP server)
 *   • Generates an RSA key pair and uploads the public key to the API app
 *   • Grants the required Okta Management API scopes
 *   • Writes every credential to .env.local
 *
 * Usage:  npm run setup   (or  node scripts/setup.mjs)
 */
import { createInterface } from "readline/promises";
import { stdin as input, stdout as output } from "process";
import { randomBytes, generateKeyPairSync, createPublicKey } from "crypto";
import { existsSync, writeFileSync } from "fs";
import { execSync, spawnSync } from "child_process";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const ENV_FILE = resolve(ROOT, ".env.local");

const DEFAULT_SCOPES = [
  "okta.users.read",
  "okta.users.manage",
  "okta.groups.read",
  "okta.groups.manage",
  "okta.apps.read",
  "okta.apps.manage",
  "okta.logs.read",
  "okta.policies.read",
  "okta.policies.manage",
  "okta.deviceAssurance.read",
  "okta.deviceAssurance.manage",
  "okta.brands.read",
  "okta.brands.manage",
  "okta.templates.read",
  "okta.templates.manage",
];

// ─── ANSI helpers ─────────────────────────────────────────────────────────────
const c = {
  reset: "\x1b[0m", bold: "\x1b[1m", dim: "\x1b[2m",
  cyan: "\x1b[36m", green: "\x1b[32m", yellow: "\x1b[33m",
  red: "\x1b[31m", white: "\x1b[37m", bgBlue: "\x1b[44m",
};
const bold   = (s) => `${c.bold}${s}${c.reset}`;
const dim    = (s) => `${c.dim}${s}${c.reset}`;
const cyan   = (s) => `${c.cyan}${s}${c.reset}`;
const green  = (s) => `${c.green}${s}${c.reset}`;
const yellow = (s) => `${c.yellow}${s}${c.reset}`;
const red    = (s) => `${c.red}${s}${c.reset}`;

const hr      = (ch = "─", n = 62) => dim(ch.repeat(n));
const section = (t) => { console.log(); console.log(hr()); console.log(bold(cyan(`  ${t}`))); console.log(hr()); };
const info    = (m) => console.log(`  ${dim("ℹ")}  ${m}`);
const ok      = (m) => console.log(`  ${green("✓")}  ${m}`);
const warn    = (m) => console.log(`  ${yellow("⚠")}  ${m}`);
const fail    = (m) => console.log(`  ${red("✗")}  ${m}`);
const step    = (m) => process.stdout.write(`  ${cyan("›")}  ${m} … `);
const mask    = (v) => !v || v.length < 8 ? "***" : v.slice(0,4) + "•".repeat(Math.min(v.length-8,20)) + v.slice(-4);

// ─── Prompt helpers ───────────────────────────────────────────────────────────
const rl = createInterface({ input, output, terminal: true });

async function ask(prompt, defaultValue = "", { secret = false, validate } = {}) {
  const def = defaultValue ? dim(` (${secret ? "***" : defaultValue})`) : "";
  while (true) {
    const raw = (await rl.question(`  ${cyan("?")}  ${prompt}${def}: `)).trim();
    const value = raw || defaultValue;
    if (validate) {
      const e = validate(value);
      if (e) { fail(e); continue; }
    }
    return value;
  }
}

async function confirm(prompt, defaultYes = true) {
  const hint = defaultYes ? dim(" (Y/n)") : dim(" (y/N)");
  const raw = (await rl.question(`  ${cyan("?")}  ${prompt}${hint}: `)).trim().toLowerCase();
  return raw ? raw === "y" || raw === "yes" : defaultYes;
}

// ─── Install helpers ──────────────────────────────────────────────────────────
function isMCPServerInstalled() {
  try { execSync("okta-mcp-server --help", { stdio: "ignore" }); return true; } catch { return false; }
}

function detectPip() {
  for (const cmd of ["pip3", "pip", "uv"]) {
    try { execSync(`${cmd} --version`, { stdio: "ignore" }); return cmd; } catch {}
  }
  return null;
}

function runInstall(cmd, label) {
  console.log(); info(`Running: ${dim(cmd)}`);
  const r = spawnSync(cmd, { shell: true, stdio: "inherit", cwd: ROOT });
  if (r.status !== 0) { fail(`${label} failed (exit ${r.status}).`); return false; }
  ok(`${label} complete.`);
  return true;
}

// ─── Okta API helpers ─────────────────────────────────────────────────────────
async function oktaFetch(method, orgUrl, path, token, body = null) {
  const res = await fetch(`${orgUrl}${path}`, {
    method,
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      Authorization: `SSWS ${token}`,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

  let data;
  try { data = await res.json(); } catch { data = {}; }

  if (!res.ok) {
    const summary = data?.errorSummary || data?.message || `HTTP ${res.status}`;
    const causes = (data?.errorCauses ?? []).map((c) => c.errorSummary).filter(Boolean);
    const detail = causes.length ? "\n    • " + causes.join("\n    • ") : "";
    throw new OktaError(`${summary}${detail}`, res.status, data);
  }
  return data;
}

class OktaError extends Error {
  constructor(message, status, body) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

async function verifyToken(orgUrl, token) {
  return oktaFetch("GET", orgUrl, "/api/v1/org", token);
}

async function createWebApp(orgUrl, token, label, redirectUri) {
  const origin = new URL(redirectUri).origin;
  return oktaFetch("POST", orgUrl, "/api/v1/apps", token, {
    name: "oidc_client",
    label,
    signOnMode: "OPENID_CONNECT",
    credentials: {
      oauthClient: {
        token_endpoint_auth_method: "client_secret_basic",
      },
    },
    settings: {
      oauthClient: {
        application_type: "web",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        redirect_uris: [redirectUri],
        post_logout_redirect_uris: [origin],
        consent_method: "TRUSTED",
      },
    },
  });
}

async function createMcpApp(orgUrl, token, label, jwk) {
  return oktaFetch("POST", orgUrl, "/api/v1/apps", token, {
    name: "oidc_client",
    label,
    signOnMode: "OPENID_CONNECT",
    credentials: {
      oauthClient: { token_endpoint_auth_method: "private_key_jwt" },
    },
    settings: {
      oauthClient: {
        application_type: "service",
        grant_types: ["client_credentials"],
        response_types: ["token"],
        jwks: { keys: [jwk] },
      },
    },
  });
}

// Okta (post-June 2023) requires service apps to have an admin role assigned
// in addition to OAuth scope grants to access the management API.
async function assignAdminRole(orgUrl, token, appId) {
  try {
    await oktaFetch("POST", orgUrl, `/api/v1/apps/${appId}/roles`, token, {
      type: "SUPER_ADMIN",
    });
    return { ok: true };
  } catch (e) {
    // Role may already be assigned or org may use newer IAM API — try that
    try {
      await oktaFetch("POST", orgUrl, `/api/v1/iam/assignees/apps/${appId}/roles`, token, {
        type: "SUPER_ADMIN",
      });
      return { ok: true };
    } catch (e2) {
      return { ok: false, reason: e2.message };
    }
  }
}

async function grantScopes(orgUrl, token, appId, scopes) {
  const granted = [];
  const failed = [];
  for (const scopeId of scopes) {
    try {
      await oktaFetch("POST", orgUrl, `/api/v1/apps/${appId}/grants`, token, {
        scopeId,
        issuer: orgUrl,
      });
      granted.push(scopeId);
    } catch (e) {
      // Scope already granted or not available — non-fatal
      failed.push({ scopeId, reason: e.message });
    }
  }
  return { granted, failed };
}

function generateKeyPair() {
  const { privateKey: privPem } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });

  // Build JWK from the generated key
  const rawJwk = createPublicKey(privPem).export({ format: "jwk" });
  const kid = randomBytes(12).toString("hex");
  const jwk = { ...rawJwk, kid, use: "sig", alg: "RS256" };

  // Inline PEM for .env (literal \n as separator)
  const privKeyInline = privPem.replace(/\n/g, "\\n");

  return { privKeyInline, jwk, kid };
}

// ─── Main ─────────────────────────────────────────────────────────────────────
async function main() {
  console.clear();
  console.log();
  console.log(`  ${c.bgBlue}${c.white}${c.bold}  Okta Agent — Setup Wizard  ${c.reset}`);
  console.log(dim("  Automatically creates Okta apps and writes .env.local — no manual console steps."));

  // ── Step 1: Dependencies ─────────────────────────────────────────────────
  section("Step 1 of 4 — Install dependencies");

  if (!existsSync(resolve(ROOT, "node_modules"))) {
    if (!runInstall("npm install", "npm install")) process.exit(1);
  } else {
    ok("node_modules already present — skipping npm install.");
  }

  if (isMCPServerInstalled()) {
    ok("okta-mcp-server already installed.");
  } else {
    const pip = detectPip();
    if (!pip) {
      fail("Could not find pip, pip3, or uv.  Please install Python 3.13+ and retry.");
      process.exit(1);
    }
    const installCmd = pip === "uv" ? "uv tool install okta-mcp-server" : `${pip} install okta-mcp-server`;
    if (!runInstall(installCmd, "okta-mcp-server")) {
      if (!runInstall(`${installCmd} --break-system-packages`, "okta-mcp-server (retry)")) process.exit(1);
    }
    if (!isMCPServerInstalled()) {
      warn("Installed but not found on PATH — you may need to add Python's bin dir to PATH.");
    }
  }

  // ── Step 2: Okta credentials ─────────────────────────────────────────────
  section("Step 2 of 4 — Okta org credentials");

  info("You need an Okta API token with super admin or app admin permissions.");
  info("Create one at: Admin Console → Security → API → Tokens → Create Token");
  console.log();

  const orgUrl = await ask("Okta org URL", "https://your-org.okta.com", {
    validate: (v) => {
      if (!v.startsWith("https://")) return "Must start with https://";
      if (v.endsWith("/")) return "Remove the trailing slash";
    },
  });

  const apiToken = await ask("Okta API token", "", {
    secret: true,
    validate: (v) => (!v ? "Required" : null),
  });

  // Verify the token
  step("Verifying token");
  let org;
  try {
    org = await verifyToken(orgUrl, apiToken);
    console.log(green("OK") + dim(` (${org.companyName ?? orgUrl})`));
  } catch (e) {
    console.log(red("FAILED"));
    fail(e.message);
    if (e.status === 401) fail("The token is invalid or expired.");
    if (e.status === 403) fail("The token does not have sufficient permissions.");
    process.exit(1);
  }

  // ── Step 3: App labels + base URL ────────────────────────────────────────
  section("Step 3 of 4 — Provision Okta applications");

  info("The wizard will now create two Okta applications on your behalf:");
  info("  • OIDC Web Application   — for user sign-in");
  info("  • API Services App       — for the Okta MCP server (management API)");
  console.log();

  const webAppLabel = await ask("Web app name", "Okta Agent Web App");
  const mcpAppLabel = await ask("MCP server app name", "Okta Agent MCP Server");
  const baseUrl = await ask("Base URL of this app", "http://localhost:3000", {
    validate: (v) => (!v.startsWith("http") ? "Must start with http:// or https://" : null),
  });
  const redirectUri = `${baseUrl.replace(/\/$/, "")}/api/auth/callback/okta`;

  // Generate RSA key pair
  step("Generating RSA-2048 key pair");
  const { privKeyInline, jwk, kid } = generateKeyPair();
  console.log(green("OK") + dim(` (kid: ${kid})`));

  // Create web app
  step(`Creating "${webAppLabel}"`);
  let webApp;
  try {
    webApp = await createWebApp(orgUrl, apiToken, webAppLabel, redirectUri);
    const cid = webApp.credentials?.oauthClient?.client_id ?? webApp.id;
    console.log(green("OK") + dim(` (client_id: ${cid})`));
  } catch (e) {
    console.log(red("FAILED"));
    fail(e.message);
    process.exit(1);
  }

  // Create API Services app
  step(`Creating "${mcpAppLabel}"`);
  let mcpApp;
  try {
    mcpApp = await createMcpApp(orgUrl, apiToken, mcpAppLabel, jwk);
    const cid = mcpApp.credentials?.oauthClient?.client_id ?? mcpApp.id;
    console.log(green("OK") + dim(` (client_id: ${cid})`));
  } catch (e) {
    console.log(red("FAILED"));
    fail(e.message);
    process.exit(1);
  }

  // Grant scopes
  step(`Granting ${DEFAULT_SCOPES.length} management API scopes`);
  const mcpAppId = mcpApp.id;
  const { granted, failed: scopesFailed } = await grantScopes(orgUrl, apiToken, mcpAppId, DEFAULT_SCOPES);
  console.log(green("OK") + dim(` (${granted.length}/${DEFAULT_SCOPES.length} granted)`));
  if (scopesFailed.length) {
    scopesFailed.forEach(({ scopeId, reason }) => warn(`  ${scopeId} — ${reason}`));
    warn("Some scopes could not be granted automatically (see above).");
    warn("You can grant them manually: Admin Console → Applications → " + mcpAppLabel + " → Okta API Scopes");
  }

  // Assign Super Administrator role (required since June 2023 for management API access)
  step("Assigning Super Administrator role to the MCP service app");
  const roleResult = await assignAdminRole(orgUrl, apiToken, mcpAppId);
  if (roleResult.ok) {
    console.log(green("OK"));
  } else {
    console.log(yellow("skipped") + dim(` (${roleResult.reason})`));
    warn("Admin role could not be assigned automatically.");
    warn("Fix manually: Admin Console → Security → Administrators → Add Administrator");
    warn(`  Search for "${mcpAppLabel}" and assign Super Administrator role.`);
  }

  // Extract credentials
  const webClientId = webApp.credentials?.oauthClient?.client_id ?? webApp.id;
  const webClientSecret = webApp.credentials?.oauthClient?.client_secret ?? "";
  const mcpClientId = mcpApp.credentials?.oauthClient?.client_id ?? mcpApp.id;
  const grantedScopes = [...granted, ...scopesFailed.map((f) => f.scopeId)].join(" ");

  if (!webClientSecret) {
    warn("Client secret not returned by the API.");
    warn("Retrieve it manually: Admin Console → Applications → " + webAppLabel + " → General → Client Credentials");
  }

  // ── Step 4: LLM provider ─────────────────────────────────────────────────
  section("Step 4 of 4 — LLM provider");

  const PROVIDERS = [
    {
      num: 1, id: "anthropic", label: "Anthropic (Claude)", url: "https://console.anthropic.com/settings/keys",
      fields: [{ envKey: "ANTHROPIC_API_KEY", secret: true, required: true }],
    },
    {
      num: 2, id: "openai", label: "OpenAI (GPT)", url: "https://platform.openai.com/api-keys",
      fields: [{ envKey: "OPENAI_API_KEY", secret: true, required: true }],
    },
    {
      num: 3, id: "google", label: "Google (Gemini)", url: "https://aistudio.google.com/apikey",
      fields: [{ envKey: "GOOGLE_GENERATIVE_AI_API_KEY", secret: true, required: true }],
    },
    {
      num: 4, id: "litellm", label: "LiteLLM (proxy)", url: "https://docs.litellm.ai/docs/proxy/quick_start",
      fields: [
        { envKey: "LITELLM_BASE_URL",  prompt: "Proxy URL",                                      secret: false, required: true,  default: "http://localhost:4000" },
        { envKey: "LITELLM_API_KEY",   prompt: "API key (leave blank if auth is disabled)",      secret: true,  required: false, default: "anything" },
        { envKey: "LITELLM_MODEL",     prompt: "Model name (e.g. gpt-4o, claude-3-5-sonnet)",   secret: false, required: true,  default: "gpt-4o" },
      ],
    },
  ];

  info("Which AI provider(s) do you want to use?");
  console.log();
  for (const p of PROVIDERS) {
    console.log(`  ${cyan(String(p.num))}  ${p.label.padEnd(22)} ${dim(p.url)}`);
  }
  console.log();

  const selRaw = await ask("Enter numbers separated by commas, or 'all'", "1");
  let selectedProviders;
  if (selRaw.trim().toLowerCase() === "all") {
    selectedProviders = PROVIDERS;
  } else {
    const nums = selRaw.split(/[\s,]+/).map((n) => parseInt(n, 10)).filter(Boolean);
    selectedProviders = PROVIDERS.filter((p) => nums.includes(p.num));
    if (selectedProviders.length === 0) {
      warn("No valid selection — defaulting to Anthropic.");
      selectedProviders = [PROVIDERS[0]];
    }
  }

  const llmKeys = {};
  for (const provider of selectedProviders) {
    console.log();
    info(`${provider.label} — ${provider.url}`);
    for (const field of provider.fields) {
      const value = await ask(field.prompt ?? field.envKey, field.default ?? "", {
        secret: field.secret,
        validate: field.required ? (v) => (!v ? "Required" : null) : undefined,
      });
      llmKeys[field.envKey] = value || field.default || "";
    }
  }

  // ── Summary ──────────────────────────────────────────────────────────────
  section("Summary — values to be written to .env.local");

  const authSecret = randomBytes(32).toString("base64");
  const rows = [
    ["AUTH_SECRET",         mask(authSecret)],
    ["OKTA_ISSUER",         orgUrl],
    ["OKTA_ORG_URL",        orgUrl],
    ["OKTA_CLIENT_ID",      webClientId],
    ["OKTA_CLIENT_SECRET",  webClientSecret ? mask(webClientSecret) : red("(not returned — add manually)")],
    ["OKTA_MCP_CLIENT_ID",  mcpClientId],
    ["OKTA_KEY_ID",         kid],
    ["OKTA_SCOPES",         grantedScopes],
    ["OKTA_PRIVATE_KEY",    dim("<RSA private key — not shown>")],
    ...Object.entries(llmKeys).map(([k, v]) => [k, mask(v)]),
  ];

  const col = Math.max(...rows.map(([k]) => k.length)) + 2;
  console.log();
  for (const [key, val] of rows) {
    console.log(`  ${cyan(key.padEnd(col))}${val}`);
  }

  // ── Overwrite guard ──────────────────────────────────────────────────────
  console.log();
  if (existsSync(ENV_FILE)) {
    warn(".env.local already exists.");
    if (!await confirm("Overwrite it?", false)) {
      info("Aborted — no files changed.");
      rl.close(); process.exit(0);
    }
  }

  if (!await confirm("Write .env.local and finish?")) {
    info("Aborted — no files changed.");
    rl.close(); process.exit(0);
  }

  // ── Write .env.local ─────────────────────────────────────────────────────
  const content = [
    `# Generated by npm run setup on ${new Date().toISOString()}`,
    ``,
    `# NextAuth`,
    `AUTH_SECRET=${authSecret}`,
    ``,
    `# Okta OIDC — Web Application (user sign-in)`,
    `# App: ${webAppLabel}  |  Redirect URI: ${redirectUri}`,
    `OKTA_CLIENT_ID=${webClientId}`,
    `OKTA_CLIENT_SECRET=${webClientSecret}`,
    `OKTA_ISSUER=${orgUrl}`,
    ``,
    `# Okta MCP Server — API Services application (Okta Management API)`,
    `# App: ${mcpAppLabel}`,
    `OKTA_ORG_URL=${orgUrl}`,
    `OKTA_MCP_CLIENT_ID=${mcpClientId}`,
    `OKTA_SCOPES=${grantedScopes}`,
    `OKTA_PRIVATE_KEY=${privKeyInline}`,
    `OKTA_KEY_ID=${kid}`,
    ``,
    `# LLM providers`,
    ...Object.entries(llmKeys).map(([k, v]) => `${k}=${v}`),
  ].join("\n") + "\n";

  writeFileSync(ENV_FILE, content, "utf8");
  ok(`.env.local written.`);

  // ── Next steps ────────────────────────────────────────────────────────────
  console.log();
  console.log(hr());
  console.log();
  console.log(`  ${green("✓")}  ${bold("Setup complete!")}`);
  console.log();
  if (!webClientSecret) {
    console.log(`  ${yellow("⚠")}  ${bold("Action required:")} OKTA_CLIENT_SECRET is empty.`);
    console.log(`     Open the Okta Admin Console → Applications → ${bold(webAppLabel)}`);
    console.log(`     → General → Client Credentials and copy the secret into ${bold(".env.local")}.`);
    console.log();
  }
  console.log("  Start the development server:");
  console.log();
  console.log(`    ${bold(cyan("npm run dev"))}`);
  console.log();
  console.log(`  Then open ${bold(baseUrl)} and sign in with Okta.`);
  console.log();
  console.log(hr());
  console.log();

  rl.close();
}

main().catch((e) => {
  console.error(red(`\nSetup failed: ${e.message}`));
  rl.close();
  process.exit(1);
});
