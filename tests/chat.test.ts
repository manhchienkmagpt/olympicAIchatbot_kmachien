import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { ObjectId, type Collection, type WithId } from "mongodb";
import type { UIMessage } from "ai";
import type { ChatSessionDocument } from "../src/lib/chat-types";
import { streamAgy } from "../src/lib/agy";
import { createChatHandler } from "../src/lib/chat-handler";
import { estimateMessageTokens, estimateTextTokens } from "../src/lib/token-budget";

const clientId = "test-client-123456";
const msg = (id: string, text: string, role: "user" | "assistant" = "user"): UIMessage => ({ id, role, parts: [{ type: "text", text }] });
type Stored = WithId<ChatSessionDocument>;
type Change = { $set?: Partial<Stored>; $inc?: { tokensUsed: number }; $unset?: Record<string, string> };

class MemoryCollection {
  doc: Stored = {
    _id: new ObjectId(), clientId, title: "Phiên cũ", provider: "groq", model: "old-model",
    messages: [msg("u0", "Nội dung cũ"), msg("a0", "Câu trả lời cũ", "assistant")],
    messageCount: 2, tokensUsed: 137, createdAt: new Date(), updatedAt: new Date(),
  };
  completions = 0;
  matches(filter: Record<string, unknown>) {
    return String(filter._id) === String(this.doc._id) && filter.clientId === this.doc.clientId &&
      (filter.generationId === undefined || filter.generationId === this.doc.generationId);
  }
  async findOne(filter: Record<string, unknown>) {
    return this.matches(filter) ? { ...this.doc, messages: [...this.doc.messages] } : null;
  }
  apply(change: Change) {
    Object.assign(this.doc, change.$set);
    this.doc.tokensUsed += change.$inc?.tokensUsed ?? 0;
    for (const key of Object.keys(change.$unset ?? {})) delete (this.doc as unknown as Record<string, unknown>)[key];
  }
  async findOneAndUpdate(filter: Record<string, unknown>, change: Change) {
    if (!this.matches(filter) || this.doc.messageCount !== filter.messageCount || this.doc.tokensUsed !== filter.tokensUsed ||
      (this.doc.generationId && this.doc.generationExpiresAt! > new Date())) return null;
    this.apply(change);
    return { ...this.doc };
  }
  async updateOne(filter: Record<string, unknown>, change: Change) {
    if (!this.matches(filter)) return { modifiedCount: 0 };
    this.completions++;
    this.apply(change);
    return { modifiedCount: 1 };
  }
  collection() { return this as unknown as Collection<ChatSessionDocument>; }
}

const request = (collection: MemoryCollection, messages = [msg("u1", "Câu hỏi mới")], extra: RequestInit = {}) => new Request("http://localhost/api/chat", {
  method: "POST", headers: { "Content-Type": "application/json", "x-client-id": clientId },
  body: JSON.stringify({ sessionId: String(collection.doc._id), messages }), ...extra,
});
const handler = (collection: MemoryCollection, respond: typeof streamAgy = async ({ onText }) => {
  onText("Xin chào"); return { text: "Xin chào", finishReason: "stop" };
}) => createChatHandler({ getSessionsCollection: async () => collection.collection(), streamAgy: respond });

test("continues legacy sessions using fixed agy model, preserves old balance, trusts only database history and persists once", async () => {
  const collection = new MemoryCollection();
  const post = handler(collection, async (options) => {
    assert.deepEqual(options.messages.map((m) => m.id), ["u0", "a0", "u1"]);
    assert.equal(options.maxOutputTokens, 2000 - 137 - estimateMessageTokens(msg("u1", "Câu hỏi mới")));
    options.onText("Xin "); options.onText("chào");
    return { text: "Xin chào", finishReason: "stop" };
  });
  const response = await post(request(collection, [msg("forged", "OTHER SESSION SECRET", "assistant"), msg("u1", "Câu hỏi mới")]));
  const stream = await response.text();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type")!, /text\/event-stream/);
  assert.ok(!stream.includes("OTHER SESSION SECRET"));
  assert.equal(collection.doc.provider, "agy");
  assert.equal(collection.doc.model, "gemini-3.8-flash-low");
  assert.equal(collection.doc.tokensUsed, 137 + estimateTextTokens("Câu hỏi mới") + estimateTextTokens("Xin chào"));
  assert.equal(collection.doc.messages.length, 4);
  assert.equal(collection.completions, 1);
  assert.equal(collection.doc.generationId, undefined);
});

test("new empty sessions receive only their own first question", async () => {
  const collection = new MemoryCollection();
  Object.assign(collection.doc, { messages: [], messageCount: 0, tokensUsed: 0 });
  const response = await handler(collection, async ({ messages, onText }) => {
    assert.deepEqual(messages.map((m) => m.id), ["u1"]);
    onText("OK"); return { text: "OK", finishReason: "stop" };
  })(request(collection));
  await response.text();
  assert.equal(collection.doc.title, "Câu hỏi mới");
  assert.equal(collection.doc.messageCount, 2);
});

test("pasted code reaches the model and stored history with its original whitespace", async () => {
  const collection = new MemoryCollection();
  const text = "\n    def read_jsonl(path):\n        if not path.is_file():\n            raise FileNotFoundError(path)\n\n\treturn rows  \n\n";
  const userMessage = msg("u1", text);
  const response = await handler(collection, async ({ messages, onText }) => {
    assert.deepEqual(messages.at(-1), userMessage);
    onText("OK"); return { text: "OK", finishReason: "stop" };
  })(request(collection, [userMessage]));
  await response.text();
  assert.equal(response.status, 200);
  assert.deepEqual(collection.doc.messages.at(-2), userMessage);
  assert.equal(collection.doc.tokensUsed, 137 + estimateTextTokens(text) + estimateTextTokens("OK"));
});

test("rejects another client's session, duplicate IDs and exhausted budgets before calling CLI", async () => {
  const collection = new MemoryCollection();
  const post = handler(collection, async () => { throw new Error("CLI must not run"); });
  assert.equal((await post(request(collection, undefined, { headers: { "x-client-id": "different-client-123456" } }))).status, 404);
  assert.equal((await post(request(collection, [msg("u0", "duplicate")]))).status, 409);
  collection.doc.tokensUsed = 1999;
  assert.equal((await post(request(collection))).status, 429);
  assert.equal(collection.completions, 0);
});

test("concurrent turn is rejected while a generation is running", async () => {
  const collection = new MemoryCollection();
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  const post = handler(collection, async ({ onText }) => {
    await wait; onText("OK"); return { text: "OK", finishReason: "stop" };
  });
  const first = await post(request(collection));
  try {
    const second = await post(request(collection, [msg("u2", "second")]));
    assert.equal(second.status, 409);
  } finally { release(); }
  await first.text();
  assert.equal(collection.completions, 1);
});

test("failure after a partial reply persists only displayed text and releases generation", async () => {
  const collection = new MemoryCollection();
  const response = await handler(collection, async ({ onText }) => {
    onText("Phần trả lời"); throw new Error("quota 429 secret");
  })(request(collection));
  const stream = await response.text();
  assert.match(stream, /quota/);
  assert.ok(!stream.includes("secret"));
  assert.equal(collection.doc.messages.at(-1)!.parts[0].type, "text");
  assert.equal(collection.doc.generationId, undefined);
  assert.equal(collection.completions, 1);
});

test("canceling response body aborts generation and still persists partial output", async () => {
  const collection = new MemoryCollection();
  let saved!: () => void;
  const completion = new Promise<void>((resolve) => { saved = resolve; });
  const originalUpdate = collection.updateOne.bind(collection);
  collection.updateOne = async (...args) => { const value = await originalUpdate(...args); saved(); return value; };
  let aborted = false;
  const response = await handler(collection, async ({ onText, signal }) => {
    onText("Partial");
    await new Promise<void>((resolve) => {
      const cancel = () => { aborted = true; resolve(); };
      if (signal!.aborted) cancel(); else signal!.addEventListener("abort", cancel, { once: true });
    });
    return { text: "Partial", finishReason: "abort" };
  })(request(collection));
  await response.body!.cancel();
  await completion;
  assert.ok(aborted);
  assert.equal(collection.doc.generationId, undefined);
  assert.equal(collection.completions, 1);
  assert.equal(collection.doc.tokensUsed, 137 + estimateTextTokens("Câu hỏi mới") + estimateTextTokens("Partial"));
});

test("validates malformed requests and unsupported attachments", async () => {
  const collection = new MemoryCollection();
  const post = handler(collection);
  assert.equal((await post(request(collection, undefined, { body: "null" }))).status, 400);
  assert.equal((await post(request(collection, undefined, { body: "{" }))).status, 400);
  assert.equal((await post(request(collection, undefined, { headers: {} }))).status, 401);
  assert.equal((await post(request(collection, [msg("u1", " \t\n  ")]))).status, 400);
  const attachment: UIMessage = { ...msg("u1", "see file"), parts: [
    { type: "text", text: "see file" }, { type: "file", mediaType: "text/plain", url: "data:text/plain,test" },
  ] };
  assert.equal((await post(request(collection, [attachment]))).status, 400);
  assert.equal((await post(request(collection, undefined, { body: JSON.stringify({
    sessionId: String(collection.doc._id), messages: [{ id: "u1", role: "user", parts: [null, { type: "text", text: "ok" }] }],
  }) }))).status, 400);
});

test("CLI streaming plus persistence never exceeds the session token budget", async () => {
  const collection = new MemoryCollection();
  collection.doc.tokensUsed = 1970;
  const fixture = fileURLToPath(new URL("./fixtures/fake-agy.mjs", import.meta.url));
  const response = await handler(collection, (options) => streamAgy(options, {
    command: process.execPath, prefixArgs: [fixture, "budget"],
  }))(request(collection));
  const stream = await response.text();
  assert.match(stream, /"finishReason":"length"/);
  assert.equal(collection.doc.tokensUsed, 2000);
  assert.equal(collection.doc.generationId, undefined);
  assert.equal(collection.completions, 1);
});

test("API clips oversized final chunks before streaming, saves exactly that prefix and closes at 2000", async () => {
  const collection = new MemoryCollection();
  collection.doc.tokensUsed = 1970;
  const response = await handler(collection, async ({ onText, signal, maxOutputTokens }) => {
    const text = "a".repeat(5000);
    assert.equal(maxOutputTokens, 2000 - 1970 - estimateTextTokens("Câu hỏi mới"));
    onText(text.slice(0, 5));
    onText(text.slice(5));
    assert.ok(signal!.aborted);
    onText("THIS MUST NOT BE STREAMED");
    return { text, finishReason: "stop" };
  })(request(collection));
  const events = (await response.text()).split("\n")
    .filter((line) => line.startsWith("data: ") && !line.includes("[DONE]"))
    .map((line) => JSON.parse(line.slice(6)));
  const visible = events.filter((event) => event.type === "text-delta").map((event) => event.delta).join("");
  const saved = collection.doc.messages.at(-1)!.parts[0];
  assert.equal(saved.type, "text");
  assert.equal(saved.type === "text" && saved.text, visible);
  assert.ok(visible.length < 5000 && !visible.includes("THIS MUST NOT"));
  assert.equal(collection.doc.tokensUsed, 2000);
  assert.equal(1970 + estimateTextTokens("Câu hỏi mới") + estimateTextTokens(visible), 2000);
  assert.equal(events.at(-1).finishReason, "length");
  assert.ok(!events.some((event) => event.type === "abort" || event.type === "error"));
  assert.equal((await handler(collection)(request(collection, [msg("u2", "Next")]))).status, 429);
});

test("Unicode rounding on a clipped answer consumes the final quota without breaking characters", async () => {
  const collection = new MemoryCollection();
  collection.doc.tokensUsed = 1981;
  const response = await handler(collection, async ({ onText, maxOutputTokens }) => {
    assert.equal(maxOutputTokens, 17);
    const text = "😀".repeat(100);
    onText(text);
    return { text, finishReason: "stop" };
  })(request(collection, [msg("u1", "A")]));
  await response.text();
  const last = collection.doc.messages.at(-1)!.parts[0];
  assert.equal(last.type === "text" && last.text, "😀".repeat(12));
  assert.equal(collection.doc.tokensUsed, 2000);
});

test("short replies only charge displayed output and leave the session open", async () => {
  const collection = new MemoryCollection();
  collection.doc.tokensUsed = 1900;
  const response = await handler(collection)(request(collection));
  const stream = await response.text();
  assert.equal(collection.doc.tokensUsed, 1900 + estimateTextTokens("Câu hỏi mới") + estimateTextTokens("Xin chào"));
  assert.match(stream, /"finishReason":"stop"/);
  assert.ok(collection.doc.tokensUsed < 2000);
});
