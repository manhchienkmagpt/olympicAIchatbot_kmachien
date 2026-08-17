import type { UIMessage } from "ai";

import { extractMessageText } from "@/lib/sessions";

/**
 * Provider-neutral, deliberately conservative estimate for newly entered text.
 * Output tokens are replaced by the provider's reported usage after streaming.
 */
export function estimateTextTokens(text: string): number {
  if (!text) return 0;
  const utf8Bytes = new TextEncoder().encode(text).length;
  const wordLikeUnits = text.trim().split(/\s+/u).filter(Boolean).length;
  return Math.max(1, Math.ceil(utf8Bytes / 3), Math.ceil(wordLikeUnits * 1.35));
}

export function estimateMessageTokens(message: UIMessage): number {
  return estimateTextTokens(extractMessageText(message));
}

