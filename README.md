# Okta Agent

An AI-powered chat assistant for managing your Okta organization using natural language. Sign in with your Okta account and ask things like *"Show failed logins in the last 24 hours"* or *"Add jane@example.com to the Engineering group"*.

Powered by the [Okta MCP Server](https://github.com/okta/okta-mcp-server) and your choice of LLM (Anthropic, OpenAI, Google, or LiteLLM).

## Demo

https://github.com/user-attachments/assets/3111ba13-7230-4003-82b0-44f45fe2bd2a

---

## Quick start

```bash
git clone <repo-url>
cd okta-agent
npm run setup
npm run dev
```

Open [http://localhost:3000](http://localhost:3000), sign in with Okta, and start chatting.

### What you need before running setup

| Requirement | Where to get it |
|---|---|
| Node.js 18+ and Python 3.13+ | [nodejs.org](https://nodejs.org), [python.org](https://python.org) |
| Okta org with admin access | Your Okta org URL, e.g. `https://acme.okta.com` |
| Okta API token | Admin Console → Security → API → Tokens → **Create Token** |
| At least one LLM API key | Anthropic, OpenAI, Google, or a LiteLLM proxy |

The setup wizard handles everything else: installs dependencies, creates Okta apps, generates credentials, and writes `.env.local`.

> **Claude Code users:** type `/setup` to launch the wizard.

---

## Supported LLM providers

Select one or more during setup. You can switch between them from the model picker in the chat header.

| Provider | Models | API key env var |
|---|---|---|
| Anthropic | Claude Sonnet 4.6, Claude Opus 4.7 | `ANTHROPIC_API_KEY` |
| OpenAI | GPT-4o, GPT-4o mini | `OPENAI_API_KEY` |
| Google | Gemini 3.6 Flash | `GOOGLE_GENERATIVE_AI_API_KEY` |
| LiteLLM | Any model via your proxy | `LITELLM_BASE_URL` + `LITELLM_MODEL` |

---

## What the agent can do

- **Users** — list, search, create, update, deactivate, delete
- **Groups** — list, create, manage membership
- **Applications** — list, view, manage
- **Authentication policies** — view and manage sign-on policies
- **System logs** — query audit logs, failed logins, suspicious activity
- **Device assurance** — view policies
- **Branding & email** — view and manage themes and templates

Destructive operations (deactivate, delete) ask for confirmation before running.

---

## Architecture

```
Browser
  └── Next.js App Router
        ├── NextAuth.js + Okta OIDC   (sign-in)
        └── /api/chat
              ├── LLM (Anthropic / OpenAI / Google / LiteLLM)
              └── Okta MCP Server (Python subprocess)
                    └── Okta Management API
```

---

## Manual setup

Skip this if you used `npm run setup`.

**1. Create two Okta apps**

In your Okta Admin Console:

- **App 1 (web login):** OIDC → Web Application. Set redirect URI to `http://localhost:3000/api/auth/callback/okta` and sign-out URI to `http://localhost:3000`.
- **App 2 (MCP server):** API Services. Under Client Credentials, switch to **Public key / Private key**, generate a key pair, copy the private key and key ID. Under Okta API Scopes, grant the scopes you need.

**2. Grant an admin role to App 2**

In Admin Console → Security → Administrators → Add Administrator, search for your App 2 and assign **Super Administrator**. This is required (since June 2023) for service apps to use the Okta Management API.

**3. Install dependencies**

```bash
npm install
pip install okta-mcp-server   # or: uv tool install okta-mcp-server
```

**4. Create `.env.local`**

```bash
# NextAuth — generate with: openssl rand -base64 32
AUTH_SECRET=

# Okta OIDC (App 1)
OKTA_CLIENT_ID=
OKTA_CLIENT_SECRET=
OKTA_ISSUER=https://your-org.okta.com

# Okta MCP Server (App 2)
OKTA_ORG_URL=https://your-org.okta.com
OKTA_MCP_CLIENT_ID=
OKTA_SCOPES=okta.users.read okta.users.manage okta.groups.read okta.groups.manage okta.apps.read okta.apps.manage okta.logs.read okta.policies.read okta.policies.manage okta.deviceAssurance.read okta.deviceAssurance.manage okta.brands.read okta.brands.manage okta.templates.read okta.templates.manage
OKTA_PRIVATE_KEY=-----BEGIN RSA PRIVATE KEY-----\n...\n-----END RSA PRIVATE KEY-----
OKTA_KEY_ID=

# LLM — add keys for the providers you want to use
ANTHROPIC_API_KEY=
OPENAI_API_KEY=
GOOGLE_GENERATIVE_AI_API_KEY=
# LITELLM_BASE_URL=http://localhost:4000
# LITELLM_API_KEY=anything
# LITELLM_MODEL=gpt-4o
```

> **Private key format:** replace real newlines with `\n` so the value is a single line.

**5. Start the server**

```bash
npm run dev
```

---

## Troubleshooting

**"Failed to connect to Okta MCP server"**
Verify `okta-mcp-server` is on your PATH (`which okta-mcp-server`) and that the four `OKTA_*` vars in `.env.local` are set.

**"You do not have permission" on tool calls**
1. Confirm the API scopes are granted on App 2 (Admin Console → App → Okta API Scopes).
2. Confirm App 2 has the **Super Administrator** admin role assigned (Security → Administrators).
3. Re-run `npm run setup` to re-grant scopes and the admin role automatically.

**No model selector / wrong model**
If only one LLM provider is configured, the selector is hidden and that provider is used. Add more API keys to `.env.local` and restart the server to see the picker.

**Sign-in fails / "Unauthorized"**
Check `AUTH_SECRET`, `OKTA_CLIENT_ID`, `OKTA_CLIENT_SECRET`, and `OKTA_ISSUER`. Confirm `http://localhost:3000/api/auth/callback/okta` is listed as a redirect URI in App 1.

**Tools return empty results after re-running setup**
The Okta MCP server caches auth tokens. Run `npm run setup` and restart `npm run dev` to clear the cache and pick up new credentials.
