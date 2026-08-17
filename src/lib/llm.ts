import "server-only";

import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";

import type { ProviderName } from "@/lib/chat-types";

const GEMINI_MODEL = "gemini-2.5-flash";
const GROQ_MODEL = "qwen/qwen3.6-27b";

export function getConfiguredProvider(): {
  provider: ProviderName;
  model: string;
} {
  const configured = process.env.LLM_PROVIDER?.toLowerCase();
  if (configured === "groq") {
    return { provider: "groq", model: GROQ_MODEL };
  }
  return { provider: "gemini", model: GEMINI_MODEL };
}

export function getLanguageModel(provider: ProviderName) {
  if (provider === "groq") {
    const apiKey = process.env.GROQ_API_KEY;
    if (!apiKey) throw new Error("GROQ_API_KEY chưa được cấu hình.");
    return createGroq({ apiKey })(GROQ_MODEL);
  }

  const apiKey =
    process.env.GEMINI_API_KEY ?? process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY chưa được cấu hình.");
  return createGoogleGenerativeAI({ apiKey })(GEMINI_MODEL);
}

export function getModelName(provider: ProviderName): string {
  return provider === "groq" ? GROQ_MODEL : GEMINI_MODEL;
}

