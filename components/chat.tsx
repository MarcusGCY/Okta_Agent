"use client";

import { Message } from "@/components/message";
import { cn } from "@/lib/utils";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { ArrowUp, Loader2, LogOut } from "lucide-react";
import { signOut } from "next-auth/react";
import { useEffect, useRef, useState, useMemo } from "react";

type ModelOption = { id: string; label: string };

type Props = {
  userName: string;
  userEmail: string;
  availableModels: ModelOption[];
};

export function Chat({ userName, userEmail, availableModels }: Props) {
  const [input, setInput] = useState("");
  const [selectedModel, setSelectedModel] = useState(availableModels[0]?.id ?? "anthropic:claude-sonnet-4-6");

  const transport = useMemo(
    () => new DefaultChatTransport({ api: "/api/chat", body: { model: selectedModel } }),
    [selectedModel],
  );
  const { messages, sendMessage, status, error } = useChat({ transport });

  const bottomRef = useRef<HTMLDivElement>(null);
  const isLoading = status === "submitted" || status === "streaming";

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const submit = () => {
    const text = input.trim();
    if (!text || isLoading) return;
    setInput("");
    sendMessage({ role: "user", parts: [{ type: "text", text }] });
  };

  return (
    <div className="flex h-screen flex-col bg-white dark:bg-neutral-950">
      {/* Header */}
      <header className="flex items-center justify-between border-b border-neutral-200 dark:border-neutral-800 px-4 py-3">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600">
            <span className="text-xs font-bold text-white">OK</span>
          </div>
          <div>
            <p className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">Okta Agent</p>
            <p className="text-xs text-neutral-500">{userEmail}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {availableModels.length > 1 && (
            <select
              value={selectedModel}
              onChange={(e) => setSelectedModel(e.target.value)}
              className="rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 px-2 py-1.5 text-xs text-neutral-600 dark:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 cursor-pointer"
            >
              {availableModels.map((m) => (
                <option key={m.id} value={m.id}>{m.label}</option>
              ))}
            </select>
          )}
          <button
            onClick={() => signOut({ callbackUrl: "/" })}
            className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs text-neutral-500 hover:bg-neutral-100 hover:text-neutral-700 dark:hover:bg-neutral-800 dark:hover:text-neutral-300 transition-colors"
          >
            <LogOut size={13} />
            Sign out
          </button>
        </div>
      </header>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto py-4">
        {messages.length === 0 ? (
          <EmptyState userName={userName} onSelect={(text) => {
            setInput(text);
            sendMessage({ role: "user", parts: [{ type: "text", text }] });
          }} />
        ) : (
          messages.map((m) => <Message key={m.id} message={m} />)
        )}
        {isLoading && messages.length > 0 && messages[messages.length - 1]?.role === "user" && (
          <div className="flex gap-3 px-4 py-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-neutral-200 dark:bg-neutral-700">
              <Loader2 size={14} className="animate-spin text-neutral-500" />
            </div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {/* Error banner */}
      {error && (
        <div className="mx-4 mb-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-800 dark:bg-red-950/40 dark:text-red-400">
          {error.message}
        </div>
      )}

      {/* Input */}
      <div className="border-t border-neutral-200 dark:border-neutral-800 p-4">
        <div className="flex items-end gap-2">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder="Ask me to manage your Okta org…"
            rows={1}
            className={cn(
              "flex-1 resize-none rounded-xl border border-neutral-300 dark:border-neutral-700",
              "bg-neutral-50 dark:bg-neutral-900",
              "px-4 py-3 text-sm text-neutral-900 dark:text-neutral-100",
              "placeholder:text-neutral-400",
              "focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20",
              "max-h-40 overflow-y-auto",
              "transition-colors"
            )}
          />
          <button
            onClick={submit}
            disabled={!input.trim() || isLoading}
            className={cn(
              "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl",
              "bg-blue-600 text-white transition-all",
              "hover:bg-blue-700 active:scale-95",
              "disabled:opacity-40 disabled:cursor-not-allowed disabled:active:scale-100"
            )}
          >
            {isLoading ? <Loader2 size={16} className="animate-spin" /> : <ArrowUp size={16} />}
          </button>
        </div>
        <p className="mt-2 text-center text-[11px] text-neutral-400">
          Enter to send · Shift+Enter for new line
        </p>
      </div>
    </div>
  );
}

function EmptyState({ userName, onSelect }: { userName: string; onSelect: (text: string) => void }) {
  const suggestions = [
    "List all users in my org",
    "Show failed login attempts in the last 24 hours",
    "List all applications and their status",
    "Show all groups and their members",
  ];

  return (
    <div className="flex flex-col items-center justify-center h-full gap-6 px-4 text-center">
      <div>
        <h2 className="text-xl font-semibold text-neutral-900 dark:text-neutral-100">
          Hi {userName.split(" ")[0]}, how can I help?
        </h2>
        <p className="mt-1 text-sm text-neutral-500">
          I can manage users, groups, apps, policies, and more in your Okta org.
        </p>
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 w-full max-w-lg">
        {suggestions.map((s) => (
          <button
            key={s}
            onClick={() => onSelect(s)}
            className={cn(
              "rounded-xl border border-neutral-200 dark:border-neutral-700",
              "bg-neutral-50 dark:bg-neutral-900",
              "px-3 py-2.5 text-left text-sm text-neutral-600 dark:text-neutral-400",
              "hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700",
              "dark:hover:border-blue-700 dark:hover:bg-blue-950/30 dark:hover:text-blue-400",
              "transition-colors"
            )}
          >
            {s}
          </button>
        ))}
      </div>
    </div>
  );
}
