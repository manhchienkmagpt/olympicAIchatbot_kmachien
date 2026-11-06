import { randomUUID } from "node:crypto";
import { createUIMessageStream, createUIMessageStreamResponse, type UIMessage } from "ai";

import { SESSION_TOKEN_LIMIT } from "@/lib/chat-types";
import { streamAgy, agyError, AGY_TIMEOUT_MS } from "@/lib/llm";
import { CHAT_MODEL, CHAT_PROVIDER } from "@/lib/model-catalog";
import { getClientId, getSessionsCollection, makeSessionTitle, parseSessionId, extractMessageText } from "@/lib/sessions";
import { stripMessageThinking } from "@/lib/strip-thinking";
import { estimateMessageTokens, estimateTextTokens } from "@/lib/token-budget";
import { TOKEN_ACCOUNTING_VERSION } from "@/lib/token-accounting";
import { fitOutput } from "@/lib/agy";

const SYSTEM_PROMPT = `Bạn là một trợ lý AI hữu ích. Hãy trả lời bằng Markdown rõ ràng.
Khi cung cấp code, luôn dùng fenced code block và ghi đúng tên ngôn ngữ.
Chỉ sử dụng nội dung trong phiên hiện tại. Không hiển thị suy nghĩ nội bộ.
Ưu tiên câu trả lời chính xác, súc tích vì mỗi phiên có ngân sách tối đa 2.000 token.`;

const apiError = (error: string, status: number) => Response.json({ error }, { status });

export function createChatHandler(dependencies = { getSessionsCollection, streamAgy }) {
  return async function POST(req: Request) {
    const clientId = getClientId(req);
    if (!clientId) return apiError("Thiếu mã người dùng.", 401);
    let body: { messages?: UIMessage[]; sessionId?: string };
    try { body = await req.json(); } catch { return apiError("Dữ liệu gửi lên không hợp lệ.", 400); }
    const sessionId = typeof body?.sessionId === "string" ? parseSessionId(body.sessionId) : null;
    if (!sessionId || !Array.isArray(body?.messages) || !body.messages.length) {
      return apiError("Phiên hoặc nội dung trò chuyện không hợp lệ.", 400);
    }
    const latest = body.messages.at(-1);
    if (!latest || latest.role !== "user" || typeof latest.id !== "string" || !latest.id || !extractMessageText(latest).trim()) {
      return apiError("Tin nhắn không hợp lệ.", 400);
    }
    if (latest.parts.some((part) => !part || part.type !== "text" || typeof part.text !== "string")) {
      return apiError("Chatbot hiện hỗ trợ tin nhắn văn bản. Hãy dán nội dung cần hỏi vào ô chat.", 400);
    }

    const collection = await dependencies.getSessionsCollection();
    const session = await collection.findOne({ _id: sessionId, clientId });
    if (!session) return apiError("Không tìm thấy phiên.", 404);
    if (session.messages.some((message) => message.id === latest.id)) {
      return apiError("Tin nhắn đã được gửi trước đó.", 409);
    }
    const inputTokens = estimateMessageTokens(latest);
    if (inputTokens >= SESSION_TOKEN_LIMIT - session.tokensUsed) {
      return apiError(`Câu hỏi vượt ngân sách còn lại (${Math.max(0, SESSION_TOKEN_LIMIT - session.tokensUsed)} token). Hãy tạo phiên mới.`, 429);
    }
    if (req.signal.aborted) return apiError("Yêu cầu đã được hủy.", 499);

    // Ignore client-supplied history. Preserve existing token balances on migration.
    const conversation = [...session.messages.map(stripMessageThinking), latest];
    const generationId = randomUUID();
    const now = new Date();
    const reserved = await collection.findOneAndUpdate({
      _id: sessionId, clientId,
      messageCount: session.messageCount, tokensUsed: session.tokensUsed,
      $or: [{ generationId: { $exists: false } }, { generationExpiresAt: { $lte: now } }],
    }, {
      $set: {
        messages: conversation, messageCount: conversation.length,
        title: session.messageCount === 0 ? makeSessionTitle(extractMessageText(latest)) : session.title,
        provider: CHAT_PROVIDER, model: CHAT_MODEL,
        tokenAccountingVersion: TOKEN_ACCOUNTING_VERSION,
        generationId, generationExpiresAt: new Date(now.getTime() + AGY_TIMEOUT_MS + 10_000), updatedAt: now,
      },
      $inc: { tokensUsed: inputTokens },
    }, { returnDocument: "after" });
    if (!reserved) return apiError("Phiên đang trả lời hoặc vừa được cập nhật. Hãy thử lại sau.", 409);

    const controller = new AbortController();
    const cancel = () => controller.abort();
    req.signal.addEventListener("abort", cancel, { once: true });
    if (req.signal.aborted) cancel();
    const responseId = randomUUID();
    const textId = randomUUID();
    const maxOutputTokens = SESSION_TOKEN_LIMIT - reserved.tokensUsed;
    let answer = "";
    const stream = createUIMessageStream({
      originalMessages: conversation,
      execute: async ({ writer }) => {
        let finishReason: "stop" | "length" | "error" = "stop";
        let budgetExhausted = false;
        writer.write({ type: "start", messageId: responseId });
        writer.write({ type: "text-start", id: textId });
        try {
          const result = await dependencies.streamAgy({
            messages: conversation, system: SYSTEM_PROMPT,
            maxOutputTokens,
            signal: controller.signal,
            onText: (delta) => {
              if (budgetExhausted || controller.signal.aborted) return;
              const candidate = answer + delta;
              const fitted = fitOutput(candidate, maxOutputTokens);
              const visibleDelta = fitted.slice(answer.length);
              answer = fitted;
              if (visibleDelta) writer.write({ type: "text-delta", id: textId, delta: visibleDelta });
              if (fitted.length < candidate.length || estimateTextTokens(fitted) >= maxOutputTokens) {
                budgetExhausted = true;
                finishReason = "length";
                controller.abort("token-budget");
              }
            },
          });
          if (result.finishReason === "length") {
            budgetExhausted = true;
            finishReason = "length";
          }
        } catch (error) {
          if (!budgetExhausted) finishReason = "error";
          if (!controller.signal.aborted) writer.write({ type: "error", errorText: agyError(error) });
        } finally {
          // Persist independently of browser consumption, including partial replies
          // after cancellation. The generation guard prevents stale overwrites.
          const completed: UIMessage[] = answer ? [...conversation, {
            id: responseId, role: "assistant", parts: [{ type: "text", text: answer }],
          }] : conversation;
          try {
            await collection.updateOne({ _id: sessionId, clientId, generationId }, {
              $set: { messages: completed, messageCount: completed.length, updatedAt: new Date() },
              // A clipped turn consumes its remaining quota, including the
              // rounding gap when the next Unicode character cannot fit.
              $inc: { tokensUsed: budgetExhausted ? maxOutputTokens : estimateTextTokens(answer) },
              $unset: { generationId: "", generationExpiresAt: "" },
            });
          } finally {
            req.signal.removeEventListener("abort", cancel);
          }
        }
        writer.write({ type: "text-end", id: textId });
        if (controller.signal.aborted && !budgetExhausted) writer.write({ type: "abort" });
        else writer.write({ type: "finish", finishReason });
      },
      onError: () => "Không thể lưu phản hồi. Vui lòng tải lại phiên để kiểm tra.",
    });
    const response = createUIMessageStreamResponse({ stream });
    const reader = response.body!.getReader();
    // Forward cancel to the process even when only the response body is canceled.
    return new Response(new ReadableStream({
      async pull(output) {
        try {
          const { done, value } = await reader.read();
          if (done) output.close(); else output.enqueue(value);
        } catch (error) { cancel(); output.error(error); }
      },
      async cancel(reason) { cancel(); await reader.cancel(reason); },
    }), { headers: response.headers });
  };
}
