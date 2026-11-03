import { extractMessageText, getClientId, getSessionsCollection, parseSessionId } from "@/lib/sessions";
import { stripThinkingBlocks } from "@/lib/strip-thinking";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const clientId = getClientId(request);
  const { id } = await context.params;
  const sessionId = parseSessionId(id);

  if (!clientId || !sessionId) {
    return Response.json({ error: "Phiên không hợp lệ." }, { status: 400 });
  }

  const collection = await getSessionsCollection();
  const session = await collection.findOne({ _id: sessionId, clientId });
  if (!session) {
    return Response.json({ error: "Không tìm thấy phiên." }, { status: 404 });
  }

  const transcript = session.messages
    .map((message) => {
      const heading = message.role === "user" ? "Bạn" : "Trợ lý";
      const content = extractMessageText(message);
      return `## ${heading}\n\n${
        message.role === "assistant" ? stripThinkingBlocks(content) : content
      }`;
    })
    .join("\n\n---\n\n");

  const markdown = `# ${session.title}\n\n> Model: ${session.model}  \n> Token đã dùng: ${session.tokensUsed}/2000\n\n${transcript}\n`;
  const filename = `chat-${session._id.toHexString()}.md`;

  return new Response(markdown, {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
