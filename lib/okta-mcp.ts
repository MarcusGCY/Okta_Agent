import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { jsonSchema } from "ai";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTool = any;

export type OktaMcpClient = {
  tools: () => Promise<Record<string, AnyTool>>;
  rawClient: Client;
  close: () => Promise<void>;
};

export async function createOktaMcpClient(): Promise<OktaMcpClient> {
  const transport = new StdioClientTransport({
    command: "okta-mcp-server",
    env: {
      // Inherit all system env vars (PATH, HOME, etc.) so the MCP server's
      // keyring and network calls work correctly, then override with Okta creds.
      ...process.env,
      OKTA_ORG_URL: process.env.OKTA_ORG_URL!,
      OKTA_CLIENT_ID: process.env.OKTA_MCP_CLIENT_ID!,
      OKTA_SCOPES: process.env.OKTA_SCOPES!,
      OKTA_PRIVATE_KEY: process.env.OKTA_PRIVATE_KEY!,
      OKTA_KEY_ID: process.env.OKTA_KEY_ID!,
      KEYRING_BACKEND: "keyrings.alt.file.PlaintextKeyring",
    },
    stderr: "ignore",
  });

  // Clear any stale cached token from the macOS Keychain so the MCP server
  // always requests a fresh token with the current OKTA_SCOPES on each start.
  try {
    const { execFileSync } = await import("child_process");
    execFileSync("python3", [
      "-c",
      "import keyring; keyring.delete_password('OktaAuthManager', 'api_token')",
    ], { stdio: "ignore" });
  } catch {
    // No cached token to clear — safe to ignore
  }

  const MCP_TIMEOUT = 110_000;

  const client = new Client({ name: "okta-agent", version: "1.0.0" });
  await client.connect(transport, { timeout: MCP_TIMEOUT });

  return {
    rawClient: client,
    tools: async () => {
      const { tools: mcpTools } = await client.listTools(undefined, { timeout: MCP_TIMEOUT });
      const result: Record<string, AnyTool> = {};

      for (const mcpTool of mcpTools) {
        const toolName = mcpTool.name;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const schema = (mcpTool.inputSchema ?? { type: "object", properties: {} }) as any;

        result[toolName] = {
          description: mcpTool.description ?? toolName,
          parameters: jsonSchema(schema),
          execute: async (args: Record<string, unknown>) => {
            const response = await client.callTool(
              { name: toolName, arguments: args },
              undefined,
              { timeout: 110_000 },
            );

            console.log(`[mcp] ${toolName} isError=${response.isError} content=`, JSON.stringify(response.content).slice(0, 300));

            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const blocks = response.content as any[];
            const text = blocks
              .map((block) => {
                if (block.type === "text") return block.text as string;
                return JSON.stringify(block);
              })
              .join("\n");

            const result = text
              || (response.structuredContent ? JSON.stringify(response.structuredContent) : "")
              || "(no result)";

            if (response.isError) {
              throw new Error(result);
            }

            return result;
          },
        };
      }

      return result;
    },
    close: async () => {
      await client.close();
    },
  };
}
