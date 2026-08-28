/**
 * Direct MCP test — run with: node scripts/test-mcp.mjs
 * Loads .env.local, connects to okta-mcp-server, and calls list_users.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

// ── Load .env.local ──────────────────────────────────────────────────────────
const envPath = resolve(process.cwd(), ".env.local");
let env = {};
try {
  const raw = readFileSync(envPath, "utf8");
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
    env[key] = val;
  }
  console.log("✓ Loaded .env.local");
} catch {
  console.error("✗ Could not load .env.local — using process.env");
  env = process.env;
}

// ── Connect to MCP server ────────────────────────────────────────────────────
const transport = new StdioClientTransport({
  command: "okta-mcp-server",
  env: {
    ...process.env,
    OKTA_ORG_URL:     env.OKTA_ORG_URL,
    OKTA_CLIENT_ID:   env.OKTA_MCP_CLIENT_ID,
    OKTA_SCOPES:      env.OKTA_SCOPES,
    OKTA_PRIVATE_KEY: env.OKTA_PRIVATE_KEY,
    OKTA_KEY_ID:      env.OKTA_KEY_ID,
    KEYRING_BACKEND:  "keyrings.alt.file.PlaintextKeyring",
  },
  stderr: "ignore",
});

const client = new Client({ name: "test-client", version: "1.0.0" });

console.log("Connecting to okta-mcp-server…");
await client.connect(transport, { timeout: 30_000 });
console.log("✓ Connected\n");

// ── List available tools ─────────────────────────────────────────────────────
const { tools } = await client.listTools(undefined, { timeout: 30_000 });
const userTools = tools.filter((t) => t.name.toLowerCase().includes("user"));
console.log(`Available tools (${tools.length} total, ${userTools.length} user-related):`);
for (const t of userTools) {
  console.log(`  • ${t.name}: ${(t.description ?? "").slice(0, 80)}`);
}
console.log();

// ── Call list_users with different arg sets ──────────────────────────────────
// ── Print list_users input schema ────────────────────────────────────────────
const listUsersTool = tools.find((t) => t.name === "list_users");
if (listUsersTool) {
  console.log("list_users inputSchema:");
  console.log(JSON.stringify(listUsersTool.inputSchema, null, 2));
  console.log();
}

// ── Try different arg sets with progressive timeouts ─────────────────────────
async function callTool(label, name, args, timeoutMs = 30_000) {
  console.log(`\n${"─".repeat(60)}\nTest: ${name}(${label})\n${"─".repeat(60)}`);
  try {
    const start = Date.now();
    const response = await client.callTool({ name, arguments: args }, undefined, { timeout: timeoutMs });
    const elapsed = ((Date.now() - start) / 1000).toFixed(1);
    const text = (response.content ?? []).filter(b => b.type === "text").map(b => b.text).join("\n");
    console.log(`✓ ${elapsed}s  isError=${response.isError}  blocks=${response.content.length}`);
    console.log(text.length > 2000 ? text.slice(0, 2000) + `\n… (${text.length} chars)` : text || "(empty)");
    return { ok: !response.isError, text };
  } catch (err) {
    console.error("✗", err.message);
    return { ok: false, text: "" };
  }
}

// 1. Plain list
await callTool("no args", "list_users", {});

// 2. Active users only
await callTool('status eq ACTIVE', "list_users", { search: 'status eq "ACTIVE"' });

// 3. Quick search for any letter (broad)
await callTool('q=a', "list_users", { q: "a" });

// 4. Profile login starts with empty (returns all)
await callTool('search=profile.login pr', "list_users", { search: "profile.login pr" });

// 5. Get scope status to see what's configured
if (tools.find(t => t.name === "get_scope_status")) {
  await callTool("", "get_scope_status", {});
}

await client.close();
console.log("\n✓ Done");
