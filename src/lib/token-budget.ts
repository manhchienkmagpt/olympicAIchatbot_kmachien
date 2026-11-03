import type { UIMessage } from "ai";

import { extractMessageText } from "./message-text";

/**
 * Provider-neutral, deliberately conservative estimate for newly entered text.
 * The same estimate bounds visible output; CLI usage includes internal tokens.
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

