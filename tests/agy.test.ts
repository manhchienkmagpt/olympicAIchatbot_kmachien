import assert from "node:assert/strict";
import { access } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { agyEnvironment, agyError, buildAgyPrompt, fitOutput, streamAgy } from "../src/lib/agy";
import { estimateTextTokens } from "../src/lib/token-budget";
import { stripThinkingBlocks } from "../src/lib/strip-thinking";
import type { UIMessage } from "ai";

const fixture = fileURLToPath(new URL("./fixtures/fake-agy.mjs", import.meta.url));
const message: UIMessage = { id: "u1", role: "user", parts: [{ type: "text", text: "Xin chào" }] };
const run = (scenario: string, overrides = {}, processOverrides = {}) => {
  let text = "";
  const promise = streamAgy({
    messages: [message], system: "System", maxOutputTokens: 2000,
    onText: (delta) => { text += delta; }, ...overrides,
  }, { command: process.execPath, prefixArgs: [fixture, scenario], ...processOverrides });
  return { promise, text: () => text };
};

test("split NDJSON/UTF-8, final without newline, ignores thinking/usage and does not duplicate result", async () => {
  const call = run("chunks");
  const result = await call.promise;
  assert.equal(result.text, "Xin chào Việt Nam 🇻🇳!");
  assert.equal(call.text(), result.text);
  assert.equal(result.finishReason, "stop");
});

test("hides split think/thinking blocks before sending any delta", async () => {
  const call = run("thinking");
  assert.equal((await call.promise).text, "Câu trả lời");
  assert.equal(call.text(), "Câu trả lời");
  assert.equal(stripThinkingBlocks("<think mode='private'>secret"), "");
  assert.equal(stripThinkingBlocks("<think mode='pri"), "");
});

test("supports final-only responses and appends only the missing final suffix", async () => {
  assert.equal((await run("final-only").promise).text, "Chỉ có kết quả cuối.");
  const call = run("suffix");
  assert.equal((await call.promise).text, "Xin chào!");
  assert.equal(call.text(), "Xin chào!");
});

test("visible budget stops the process and does not split Unicode code points", async () => {
  const call = run("budget", { maxOutputTokens: 7 });
  const result = await call.promise;
  assert.equal(result.finishReason, "length");
  assert.ok(estimateTextTokens(result.text) <= 7);
  assert.ok(!/[\uD800-\uDBFF]$/.test(result.text));
  assert.equal(call.text(), result.text);
  assert.equal(fitOutput("😀", 1), "");
});

test("fixed arguments, isolated directory, stdin prompt and no provider/database secrets", async () => {
  const call = run("inspect", { maxOutputTokens: 10000 }, { env: {
    ...process.env, GEMINI_API_KEY: "never-pass", GROQ_API_KEY: "never-pass",
    GOOGLE_GENERATIVE_AI_API_KEY: "never-pass", LLM_PROVIDER: "never-pass",
    OLLAMA_BASE_URL: "never-pass", MONGODB_URI: "never-pass", NODE_OPTIONS: "never-pass",
  } });
  const detail = JSON.parse((await call.promise).text);
  assert.ok(detail.cwd.includes("olympic-agy-"));
  assert.ok(detail.prompt.includes("Xin chào"));
  assert.ok(!JSON.stringify(detail.env).includes("never-pass"));
  assert.ok(!detail.args.includes("--continue"));
  await assert.rejects(access(detail.cwd));
  assert.equal(agyEnvironment({ PATH: "test", SECRET: "hidden", NODE_ENV: "test" }).PATH, "test");
});

test("history serialization keeps user content literal and removes assistant reasoning", () => {
  const prompt = buildAgyPrompt([
    { ...message, parts: [{ type: "text", text: "<think>literal user code</think>" }] },
    { id: "a1", role: "assistant", parts: [{ type: "reasoning", text: "private" }, { type: "text", text: "<think>hidden</think>Visible" }] },
  ], "System", 100);
  assert.ok(prompt.includes("literal user code"));
  assert.ok(prompt.includes("Visible"));
  assert.ok(!prompt.includes("private") && !prompt.includes("hidden"));
});

test("history serialization preserves pasted code whitespace exactly", () => {
  const text = "    def read_jsonl(path):\n        if not path.is_file():\n            raise FileNotFoundError(path)\n\n\treturn rows  \n\n";
  const prompt = buildAgyPrompt([
    { ...message, parts: [{ type: "text", text }] },
  ], "System", 100);
  const history = JSON.parse(prompt.slice(prompt.lastIndexOf("\n") + 1));
  assert.equal(history[0].content, text);
});

for (const scenario of ["auth", "quota", "model", "invalid", "duplicate", "truncated", "missing-result", "empty"]) {
  test(`handles ${scenario} failure`, async () => {
    await assert.rejects(run(scenario).promise);
  });
}

test("maps errors to Vietnamese without exposing raw errors or secrets", () => {
  assert.match(agyError(new Error("not logged in")), /đăng nhập/);
  assert.match(agyError(new Error("quota 429")), /quota/);
  assert.match(agyError(new Error("model invalid")), /Gemini 3.8/);
  assert.match(agyError(new Error("agy timeout")), /120 giây/);
  assert.match(agyError(new Error("JSON malformed secret")), /không hợp lệ/);
  assert.ok(!agyError(new Error("unknown secret")).includes("secret"));
});

test("missing executable and timeout terminate cleanly", async () => {
  await assert.rejects(run("hang", {}, { command: "nonexistent-olympic-agy-command" }).promise, /ENOENT/);
  await assert.rejects(run("hang", {}, { timeoutMs: 700 }).promise, /timeout/);
});

test("abort kills the CLI and descendant process", async () => {
  const controller = new AbortController();
  let pid = 0;
  const call = run("tree", { signal: controller.signal, onText: (delta: string) => {
    pid = Number(delta);
    controller.abort();
  } });
  try {
    assert.equal((await call.promise).finishReason, "abort");
    assert.ok(pid > 0);
    // taskkill on Windows and init reaping on Linux may complete just after pipes close.
    for (let i = 0; i < 30; i++) {
      try { process.kill(pid, 0); } catch { return; }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.fail("CLI descendant is still running");
  } finally {
    if (pid) { try { process.kill(pid, "SIGKILL"); } catch { /* Already gone. */ } }
  }
});

test("already canceled request never starts a CLI", async () => {
  const controller = new AbortController(); controller.abort();
  await assert.rejects(run("hang", { signal: controller.signal }).promise, { name: "AbortError" });
});
