import type { UIMessage } from "ai";

/** Removes private reasoning from both complete and streaming text. */
export function stripThinkingBlocks(text: string): string {
  let visible = text.replace(
    /<(think|thinking)(?:\s[^>]*)?>[\s\S]*?<\/\1\s*>/gi,
    "",
  );

  // While streaming, hide everything after an opening tag until its closing
  // tag arrives. This prevents private reasoning from flashing in the UI.
  const unclosedTag = /<(?:think|thinking)(?:\s[^>]*)?>/i.exec(visible);
  if (unclosedTag) {
    visible = visible.slice(0, unclosedTag.index);
  }

  // Also suppress a tag that is currently split across stream chunks.
  return visible.replace(/<(?:t(?:h(?:i(?:n(?:k(?:i(?:n(?:g)?)?)?)?)?)?)?)?(?:\s[^>]*)?$/i, "");
}

export function stripMessageThinking(message: UIMessage): UIMessage {
  if (message.role !== "assistant") return message;
  const parts: UIMessage["parts"] = [];

  for (const part of message.parts) {
    if (part.type === "reasoning") continue;
    if (part.type === "text") {
      parts.push({ ...part, text: stripThinkingBlocks(part.text) });
    } else {
      parts.push(part);
    }
  }

  return {
    ...message,
    parts,
  };
}
