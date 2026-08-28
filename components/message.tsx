"use client";

import { cn } from "@/lib/utils";
import { isTextUIPart, isToolUIPart, isDynamicToolUIPart } from "ai";
import type { UIMessage } from "ai";
import { ChevronDown, ChevronRight, Terminal } from "lucide-react";
import { useState } from "react";

type Props = {
  message: UIMessage;
};

export function Message({ message }: Props) {
  const isUser = message.role === "user";

  return (
    <div className={cn("flex gap-3 px-4 py-3", isUser && "flex-row-reverse")}>
      <div
        className={cn(
          "flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
          isUser
            ? "bg-blue-600 text-white"
            : "bg-neutral-200 text-neutral-700 dark:bg-neutral-700 dark:text-neutral-200"
        )}
      >
        {isUser ? "You" : "AI"}
      </div>

      <div className={cn("flex max-w-[80%] flex-col gap-2", isUser && "items-end")}>
        {message.parts.map((part, i) => {
          if (isTextUIPart(part)) {
            return (
              <div
                key={i}
                className={cn(
                  "rounded-2xl px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap",
                  isUser
                    ? "bg-blue-600 text-white"
                    : "bg-neutral-100 text-neutral-900 dark:bg-neutral-800 dark:text-neutral-100"
                )}
              >
                {part.text}
              </div>
            );
          }

          if (isToolUIPart(part) || isDynamicToolUIPart(part)) {
            // Both ToolUIPart and DynamicToolUIPart have toolName, input, output, state
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const toolPart = part as any;
            return (
              <ToolCall
                key={i}
                toolName={toolPart.toolName ?? String(part.type).replace("tool-", "")}
                state={toolPart.state ?? "input-streaming"}
                input={toolPart.input}
                output={toolPart.output}
              />
            );
          }

          return null;
        })}
      </div>
    </div>
  );
}

function ToolCall({
  toolName,
  state,
  input,
  output,
}: {
  toolName: string;
  state: string;
  input: unknown;
  output: unknown;
}) {
  const [open, setOpen] = useState(false);
  const isDone = state === "output-available" || state === "output-error";

  return (
    <div className="rounded-xl border border-neutral-200 bg-neutral-50 text-xs dark:border-neutral-700 dark:bg-neutral-900">
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100"
      >
        <Terminal size={12} />
        <span className="font-mono font-medium">{toolName}</span>
        <span
          className={cn(
            "ml-auto rounded-full px-1.5 py-0.5 text-[10px] font-medium",
            isDone
              ? "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400"
              : "bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-400"
          )}
        >
          {isDone ? "done" : "running…"}
        </span>
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
      </button>

      {open && (
        <div className="border-t border-neutral-200 dark:border-neutral-700 px-3 py-2 space-y-2">
          {input !== undefined && (
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-wide text-neutral-400 mb-1">Input</p>
              <pre className="overflow-x-auto text-neutral-700 dark:text-neutral-300">
                {typeof input === "string" ? input : JSON.stringify(input, null, 2)}
              </pre>
            </div>
          )}
          {isDone && output !== undefined && (
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-wide text-neutral-400 mb-1">Output</p>
              <pre className="overflow-x-auto text-neutral-700 dark:text-neutral-300">
                {typeof output === "string" ? output : JSON.stringify(output, null, 2)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
