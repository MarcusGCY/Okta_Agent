import { auth } from "@/auth";
import { Chat } from "@/components/chat";
import { redirect } from "next/navigation";

const ALL_MODELS = [
  { id: "anthropic:claude-sonnet-4-6", label: "Claude Sonnet 4.6", provider: "anthropic" },
  { id: "anthropic:claude-opus-4-7", label: "Claude Opus 4.7", provider: "anthropic" },
  { id: "openai:gpt-4o", label: "GPT-4o", provider: "openai" },
  { id: "openai:gpt-4o-mini", label: "GPT-4o mini", provider: "openai" },
  { id: "google:gemini-3.6-flash", label: "Gemini 3.6 Flash", provider: "google" },
  { id: "litellm", label: "LiteLLM", provider: "litellm" },
] as const;

const PROVIDER_ENV_KEYS: Record<string, string> = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  google: "GOOGLE_GENERATIVE_AI_API_KEY",
  litellm: "LITELLM_BASE_URL",
};

export default async function ChatPage() {
  const session = await auth();
  if (!session?.user) redirect("/");

  const availableModels = ALL_MODELS.filter(
    (m) => !!process.env[PROVIDER_ENV_KEYS[m.provider]],
  );

  return (
    <Chat
      userName={session.user.name ?? "Admin"}
      userEmail={session.user.email ?? ""}
      availableModels={availableModels.map(({ id, label }) => ({ id, label }))}
    />
  );
}
