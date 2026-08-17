import { convertToModelMessages, streamText, type UIMessage } from "ai";

import { SESSION_TOKEN_LIMIT } from "@/lib/chat-types";
import { getLanguageModel } from "@/lib/llm";
import {
  extractMessageText,
  getClientId,
  getSessionsCollection,
  makeSessionTitle,
  messagesMatch,
  parseSessionId,
} from "@/lib/sessions";
import { estimateMessageTokens, estimateTextTokens } from "@/lib/token-budget";

export const maxDuration = 60;

const SYSTEM_PROMPT = `Bạn là một trợ lý AI hữu ích. Hãy trả lời bằng Markdown rõ ràng.
Khi cung cấp code, luôn dùng fenced code block và ghi đúng tên ngôn ngữ.
Không nhắc đến các cuộc trò chuyện khác; chỉ sử dụng nội dung trong phiên hiện tại.
Ưu tiên câu trả lời chính xác, súc tích vì mỗi phiên có ngân sách tối đa 2.000 token.`;

interface ChatRequestBody {
  messages?: UIMessage[];
  sessionId?: string;
}

function apiError(message: string, status: number) {
  return Response.json({ error: message }, { status });
}

export async function POST(req: Request) {
  const clientId = getClientId(req);
  if (!clientId) return apiError("Thiếu mã người dùng.", 401);

  let body: ChatRequestBody;
  try {
    body = (await req.json()) as ChatRequestBody;
  } catch {
    return apiError("Dữ liệu gửi lên không hợp lệ.", 400);
  }

  const sessionId = body.sessionId ? parseSessionId(body.sessionId) : null;
  const messages = body.messages;
  if (!sessionId || !Array.isArray(messages) || messages.length === 0) {
    return apiError("Phiên hoặc nội dung trò chuyện không hợp lệ.", 400);
  }

  const collection = await getSessionsCollection();
  const session = await collection.findOne({ _id: sessionId, clientId });
  if (!session) return apiError("Không tìm thấy phiên.", 404);

  const latestMessage = messages.at(-1);
  const previousMessages = messages.slice(0, -1);
  if (
    latestMessage?.role !== "user" ||
    !extractMessageText(latestMessage) ||
    !messagesMatch(previousMessages, session.messages)
  ) {
    return apiError(
      "Lịch sử phiên đã thay đổi. Hãy tải lại phiên trước khi gửi tiếp.",
      409,
    );
  }

  const inputTokens = estimateMessageTokens(latestMessage);
  const remainingBeforeInput = SESSION_TOKEN_LIMIT - session.tokensUsed;
  if (inputTokens >= remainingBeforeInput) {
    return apiError(
      `Câu hỏi vượt ngân sách còn lại (${remainingBeforeInput} token). Hãy tạo phiên mới.`,
      429,
    );
  }

  let model;
  try {
    model = getLanguageModel(session.provider);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Model chưa được cấu hình.";
    return apiError(message, 503);
  }

  const title =
    session.messageCount === 0
      ? makeSessionTitle(extractMessageText(latestMessage))
      : session.title;
  const now = new Date();
  const reservedSession = await collection.findOneAndUpdate(
    {
      _id: sessionId,
      clientId,
      messageCount: session.messageCount,
      tokensUsed: {
        $eq: session.tokensUsed,
        $lte: SESSION_TOKEN_LIMIT - inputTokens - 1,
      },
    },
    {
      $set: {
        messages,
        messageCount: messages.length,
        title,
        updatedAt: now,
      },
      $inc: { tokensUsed: inputTokens },
    },
    { returnDocument: "after" },
  );

  if (!reservedSession) {
    return apiError("Phiên vừa được cập nhật ở nơi khác. Hãy thử lại.", 409);
  }

  const maxOutputTokens = SESSION_TOKEN_LIMIT - reservedSession.tokensUsed;

  const result = streamText({
    model,
    system: SYSTEM_PROMPT,
    messages: await convertToModelMessages(messages),
    maxOutputTokens,
    temperature: 0.6,
  });

  return result.toUIMessageStreamResponse({
    originalMessages: messages,
    onEnd: async ({ messages: completedMessages, responseMessage }) => {
      const usage = await result.usage;
      const fallbackOutput = estimateTextTokens(
        extractMessageText(responseMessage),
      );
      const outputTokens = Math.min(
        maxOutputTokens,
        Math.max(0, usage.outputTokens ?? fallbackOutput),
      );

      await collection.updateOne(
        { _id: sessionId, clientId },
        {
          $set: {
            messages: completedMessages,
            messageCount: completedMessages.length,
            updatedAt: new Date(),
          },
          $inc: { tokensUsed: outputTokens },
        },
      );
    },
    onError: (error) => {
      console.error("Chat stream failed", error);
      return "Không thể nhận phản hồi từ model. Vui lòng kiểm tra API key và thử lại.";
    },
  });
}
