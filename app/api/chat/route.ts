import { auth } from "@/auth";
import { createOktaMcpClient } from "@/lib/okta-mcp";
import { anthropic } from "@ai-sdk/anthropic";
import { google } from "@ai-sdk/google";
import { createOpenAI, openai } from "@ai-sdk/openai";
import { convertToModelMessages, stepCountIs, streamText } from "ai";
import type { LanguageModel } from "ai";

function resolveModel(modelString: string): LanguageModel {
  const colonIdx = modelString.indexOf(":");
  // "litellm" has no colon — treat the whole string as the provider name
  const provider = colonIdx !== -1 ? modelString.slice(0, colonIdx) : modelString;
  const modelId  = colonIdx !== -1 ? modelString.slice(colonIdx + 1) : "";
  switch (provider) {
    case "openai": return openai(modelId);
    case "google": return google(modelId);
    case "litellm": {
      const litellm = createOpenAI({
        baseURL: process.env.LITELLM_BASE_URL ?? "http://localhost:4000",
        apiKey: process.env.LITELLM_API_KEY ?? "anything",
      });
      // Use .chat() explicitly — the default call uses the Responses API
      // which LiteLLM doesn't support, causing text-start/text-end mismatches.
      return litellm.chat(process.env.LITELLM_MODEL ?? "gpt-4o");
    }
    default: return anthropic(modelId || provider || "claude-sonnet-4-6");
  }
}

export const maxDuration = 120;

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user) {
    return new Response("Unauthorized", { status: 401 });
  }

  const { messages, model: modelString = "anthropic:claude-sonnet-4-6" } = await req.json();

  const mcpClient = await createOktaMcpClient();
  let tools: Awaited<ReturnType<typeof mcpClient.tools>>;

  try {
    tools = await mcpClient.tools();
  } catch (err) {
    await mcpClient.close();
    console.error("Failed to load MCP tools:", err);
    return new Response("Failed to connect to Okta MCP server", { status: 503 });
  }

  try {
    const result = streamText({
      model: resolveModel(modelString),
      system: `You are an Okta admin assistant helping ${session.user.name ?? "an admin"} (${session.user.email}) manage their Okta organization.

You have access to tools for managing users, groups, applications, policies, device assurance, system logs, branding, and email customization.

Guidelines:
- Always confirm before executing destructive operations (delete, deactivate, remove)
- Show results in a clear, readable format
- For bulk operations, display a summary and ask for confirmation
- If a tool call fails, explain what went wrong and suggest alternatives
- Use get_scope_status if you are unsure which tools are available`,
      messages: await convertToModelMessages(messages),
      tools,
      stopWhen: stepCountIs(15),
      onError: async (event) => {
        console.error("Stream error:", event.error);
        await mcpClient.close();
      },
      onFinish: async () => {
        await mcpClient.close();
      },
    });

    return result.toUIMessageStreamResponse();
  } catch (err) {
    await mcpClient.close();
    const message = err instanceof Error ? err.message : "An unexpected error occurred";
    return new Response(JSON.stringify({ error: message }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }
}
