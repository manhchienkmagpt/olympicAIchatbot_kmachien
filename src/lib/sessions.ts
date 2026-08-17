import "server-only";

import { ObjectId, type Collection } from "mongodb";
import type { UIMessage } from "ai";

import type { ChatSessionDocument } from "@/lib/chat-types";
import { getDatabase } from "@/lib/mongodb";

let indexesPromise: Promise<string> | undefined;

export async function getSessionsCollection(): Promise<
  Collection<ChatSessionDocument>
> {
  const database = await getDatabase();
  const collection = database.collection<ChatSessionDocument>("sessions");

  indexesPromise ??= collection.createIndex({ clientId: 1, updatedAt: -1 });
  await indexesPromise;

  return collection;
}

export function getClientId(request: Request): string | null {
  const value = request.headers.get("x-client-id")?.trim();
  if (!value || value.length < 16 || value.length > 128) return null;
  if (!/^[a-zA-Z0-9_-]+$/.test(value)) return null;
  return value;
}

export function parseSessionId(id: string): ObjectId | null {
  return ObjectId.isValid(id) ? new ObjectId(id) : null;
}

export function extractMessageText(message: UIMessage | undefined): string {
  if (!message) return "";

  return message.parts
    .filter(
      (part): part is Extract<(typeof message.parts)[number], { type: "text" }> =>
        part.type === "text",
    )
    .map((part) => part.text)
    .join("\n")
    .trim();
}

export function makeSessionTitle(text: string): string {
  const compact = text.replace(/\s+/g, " ").trim();
  if (!compact) return "Cuộc trò chuyện mới";
  return compact.length > 52 ? `${compact.slice(0, 49)}...` : compact;
}

export function messagesMatch(left: UIMessage[], right: UIMessage[]): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

