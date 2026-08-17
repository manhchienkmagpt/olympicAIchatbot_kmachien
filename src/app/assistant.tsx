"use client";

import { AssistantRuntimeProvider } from "@assistant-ui/react";
import {
  useChatRuntime,
  AssistantChatTransport,
} from "@assistant-ui/react-ai-sdk";
import { lastAssistantMessageIsCompleteWithToolCalls } from "ai";
import { Thread } from "@/components/thread";
import type { ChatSession } from "@/lib/chat-types";

interface AssistantProps {
  session: ChatSession;
  clientId: string;
  readOnly: boolean;
  onFinished: () => void | Promise<void>;
}

export const Assistant = ({
  session,
  clientId,
  readOnly,
  onFinished,
}: AssistantProps) => {
  const runtime = useChatRuntime({
    id: session.id,
    messages: session.messages,
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithToolCalls,
    transport: new AssistantChatTransport({
      api: "/api/chat",
      headers: { "x-client-id": clientId },
      body: { sessionId: session.id },
    }),
    onFinish: () => {
      void onFinished();
    },
  });

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <div className="h-full">
        <Thread readOnly={readOnly} />
      </div>
    </AssistantRuntimeProvider>
  );
};
