import type { UIMessage } from "ai";
import type { ObjectId } from "mongodb";

export const SESSION_TOKEN_LIMIT = 2_000;

export type ProviderName = "gemini" | "groq";

export interface ChatSessionDocument {
  _id?: ObjectId;
  clientId: string;
  title: string;
  provider: ProviderName;
  model: string;
  messages: UIMessage[];
  messageCount: number;
  tokensUsed: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface SessionSummary {
  id: string;
  title: string;
  provider: ProviderName;
  model: string;
  messageCount: number;
  tokensUsed: number;
  createdAt: string;
  updatedAt: string;
}

export interface ChatSession extends SessionSummary {
  messages: UIMessage[];
}
