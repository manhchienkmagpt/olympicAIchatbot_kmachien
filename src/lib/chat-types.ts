import type { UIMessage } from "ai";
import type { ObjectId } from "mongodb";

export const SESSION_TOKEN_LIMIT = 2_000;

// Old values remain readable in stored sessions until their next chat turn.
export type ProviderName = "agy" | "gemini" | "groq" | "ollama";

export interface ChatSessionDocument {
  _id?: ObjectId;
  clientId: string;
  title: string;
  provider: ProviderName;
  model: string;
  messages: UIMessage[];
  messageCount: number;
  tokensUsed: number;
  tokenAccountingVersion?: number;
  generationId?: string;
  generationExpiresAt?: Date;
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
