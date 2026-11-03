import { CHAT_MODEL, CHAT_PROVIDER } from "@/lib/model-catalog";
import { getClientId, getSessionsCollection } from "@/lib/sessions";
import { TOKEN_ACCOUNTING_VERSION } from "@/lib/token-accounting";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const clientId = getClientId(request);
  if (!clientId) {
    return Response.json({ error: "Thiếu mã người dùng." }, { status: 401 });
  }

  const collection = await getSessionsCollection();
  const sessions = await collection
    .find({ clientId, messageCount: { $gt: 0 } })
    .sort({ updatedAt: -1 })
    .project({ messages: 0, clientId: 0 })
    .toArray();

  return Response.json({
    sessions: sessions.map((session) => ({
      id: session._id.toHexString(),
      title: session.title,
      provider: session.provider,
      model: session.model,
      messageCount: session.messageCount,
      tokensUsed: session.tokensUsed,
      createdAt: session.createdAt.toISOString(),
      updatedAt: session.updatedAt.toISOString(),
    })),
  });
}

export async function POST(request: Request) {
  const clientId = getClientId(request);
  if (!clientId) {
    return Response.json({ error: "Thiếu mã người dùng." }, { status: 401 });
  }

  const collection = await getSessionsCollection();
  const now = new Date();
  const provider = CHAT_PROVIDER;
  const model = CHAT_MODEL;

  // Empty drafts are invisible in history, so retaining more than one is wasteful.
  await collection.deleteMany({ clientId, messageCount: 0 });

  const result = await collection.insertOne({
    clientId,
    title: "Cuộc trò chuyện mới",
    provider,
    model,
    messages: [],
    messageCount: 0,
    tokensUsed: 0,
    tokenAccountingVersion: TOKEN_ACCOUNTING_VERSION,
    createdAt: now,
    updatedAt: now,
  });

  return Response.json(
    {
      session: {
        id: result.insertedId.toHexString(),
        title: "Cuộc trò chuyện mới",
        provider,
        model,
        messages: [],
        messageCount: 0,
        tokensUsed: 0,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      },
    },
    { status: 201 },
  );
}
