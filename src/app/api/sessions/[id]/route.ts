import { getClientId, getSessionsCollection, parseSessionId } from "@/lib/sessions";
import { stripMessageThinking } from "@/lib/strip-thinking";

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

  return Response.json({
    session: {
      id: session._id.toHexString(),
      title: session.title,
      provider: session.provider,
      model: session.model,
      messages: session.messages.map(stripMessageThinking),
      messageCount: session.messageCount,
      tokensUsed: session.tokensUsed,
      createdAt: session.createdAt.toISOString(),
      updatedAt: session.updatedAt.toISOString(),
    },
  });
}

export async function DELETE(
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
  const result = await collection.deleteOne({ _id: sessionId, clientId });
  if (!result.deletedCount) {
    return Response.json({ error: "Không tìm thấy phiên." }, { status: 404 });
  }

  return new Response(null, { status: 204 });
}
