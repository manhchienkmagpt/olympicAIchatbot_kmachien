import type { UIMessage } from "ai";

import { stripMessageThinking } from "@/lib/strip-thinking";
import { estimateMessageTokens } from "@/lib/token-budget";

export const TOKEN_ACCOUNTING_VERSION = 2;

/** Counts only user-visible message content and excludes all reasoning parts. */
export function estimateVisibleConversationTokens(messages: UIMessage[]): number {
  return messages.reduce(
    (total, message) =>
      total + estimateMessageTokens(stripMessageThinking(message)),
    0,
  );
}
