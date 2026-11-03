import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { UIMessage } from "ai";

import { extractMessageText } from "./message-text";
import { AGY_EFFORT, AGY_MODEL } from "./model-catalog";
import { stripMessageThinking, stripThinkingBlocks } from "./strip-thinking";
import { estimateTextTokens } from "./token-budget";

export const AGY_TIMEOUT_MS = 120_000;
export const AGY_SETTINGS = {
  toolPermission: "strict",
  permissions: {
    deny: ["read_file(*)", "write_file(*)", "command(*)", "read_url(*)", "execute_url(*)", "mcp(*)"],
  },
};

export interface AgyOptions {
  messages: UIMessage[];
  system: string;
  maxOutputTokens: number;
  signal?: AbortSignal;
  onText: (delta: string) => void;
}

// Injectable process settings are used by the fake CLI tests, never by HTTP input.
export interface AgyProcessOptions {
  command?: string;
  prefixArgs?: string[];
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
}

export function agyEnvironment(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  // Only pass OS/runtime settings. In particular, do not pass database secrets,
  // API credentials, provider overrides, NODE_OPTIONS, or plugin configuration.
  const allowed = /^(PATH|PATHEXT|HOME|USERPROFILE|LOCALAPPDATA|APPDATA|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|TMPDIR|LANG|LC_.*|TZ|XDG_.*|SSL_CERT_FILE|SSL_CERT_DIR|HTTPS?_PROXY|ALL_PROXY|NO_PROXY)$/i;
  return { ...Object.fromEntries(Object.entries(source).filter(([key]) => allowed.test(key))), NODE_ENV: "production" };
}

export function agyError(error: unknown): string {
  const detail = error instanceof Error ? error.message : String(error);
  if (/ENOENT/i.test(detail)) return "Không tìm thấy agy CLI. Hãy kiểm tra image Docker đã cài agy.";
  if (/auth|not logged|not signed|sign.?in|credential|oauth|login/i.test(detail)) return "agy chưa đăng nhập hoặc phiên đăng nhập đã hết hạn. Hãy đăng nhập lại trong container.";
  if (/quota|rate.?limit|resource.?exhausted|429|credits/i.test(detail)) return "Tài khoản agy đã hết quota hoặc bị giới hạn tốc độ. Vui lòng thử lại sau.";
  if (/model|effort/i.test(detail)) return "Gemini 3.8 Flash với effort low chưa khả dụng cho tài khoản agy này.";
  if (/timeout|timed out|print_timeout/i.test(detail)) return "agy không phản hồi trong 120 giây. Vui lòng thử lại.";
  if (/protocol|JSON|stream|result|response/i.test(detail)) return "Dữ liệu phản hồi từ agy không hợp lệ. Vui lòng thử lại.";
  return "Không thể nhận phản hồi từ agy. Vui lòng kiểm tra đăng nhập và kết nối rồi thử lại.";
}

export function buildAgyPrompt(messages: UIMessage[], system: string, maxOutputTokens: number): string {
  const history = messages
    .filter((message) => message.role === "user" || message.role === "assistant")
    .map((message) => ({
      role: message.role,
      content: extractMessageText(message.role === "assistant" ? stripMessageThinking(message) : message),
    }));
  return `${system}\nChỉ trả lời tin nhắn user cuối cùng trong lịch sử JSON bên dưới.\nKhông gọi công cụ, không đọc file hoặc truy cập bất kỳ phiên nào khác.\nNgân sách câu trả lời còn lại: ${maxOutputTokens} token hiển thị.\n\nLỊCH SỬ PHIÊN (JSON):\n${JSON.stringify(history)}`;
}

/** Longest code-point prefix whose conservative token estimate fits. */
export function fitOutput(text: string, limit: number): string {
  if (estimateTextTokens(text) <= limit) return text;
  const chars = Array.from(text);
  let low = 0;
  let high = chars.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (estimateTextTokens(chars.slice(0, mid).join("")) <= limit) low = mid;
    else high = mid - 1;
  }
  return chars.slice(0, low).join("");
}

export async function streamAgy(options: AgyOptions, processOptions: AgyProcessOptions = {}) {
  const { signal, onText, maxOutputTokens } = options;
  signal?.throwIfAborted();
  const cwd = await mkdtemp(join(tmpdir(), "olympic-agy-"));
  let rawText = "";
  let visibleText = "";
  let limited = false;
  let aborted = false;
  let failure: Error | undefined;
  let stderr = "";
  let resultSeen = false;
  let buffer = "";
  let bytes = 0;
  let child: ChildProcessWithoutNullStreams;
  try {
    child = spawn(/*turbopackIgnore: true*/ processOptions.command ?? "agy", [
    ...(processOptions.prefixArgs ?? []),
    "--input-format", "stream-json", "--output-format", "stream-json",
    "--model", AGY_MODEL, "--effort", AGY_EFFORT,
    "--disable-slash-commands", "--settings", JSON.stringify(AGY_SETTINGS),
  ], {
    cwd,
    env: agyEnvironment(processOptions.env ?? process.env),
    shell: false,
    windowsHide: true,
    detached: process.platform !== "win32",
    stdio: ["pipe", "pipe", "pipe"],
    });
  } catch (error) {
    await rm(cwd, { recursive: true, force: true });
    throw error;
  }

  const killTree = (force = false) => {
    if (!child.pid) return;
    if (process.platform === "win32") {
      // Production runs on Linux; keep local Windows cancellation functional.
      spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" })
        .on("error", () => child.kill());
    } else {
      try { process.kill(-child.pid, force ? "SIGKILL" : "SIGTERM"); } catch { /* Already exited. */ }
    }
  };
  let killTimer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    killTree();
    killTimer ??= setTimeout(() => killTree(true), 500);
    killTimer.unref();
  };
  const cancel = () => { aborted = true; stop(); };
  const timer = setTimeout(() => { failure = new Error("agy timeout"); stop(); }, processOptions.timeoutMs ?? AGY_TIMEOUT_MS);
  timer.unref();
  signal?.addEventListener("abort", cancel, { once: true });
  // Register immediately: a missing executable emits error before stdout ends.
  const completion = new Promise<number | null>((resolve) => {
    child.once("error", (error) => { failure = error; });
    child.once("exit", () => {
      if (process.platform !== "win32") killTree(true);
    });
    child.once("close", (code) => resolve(code));
  });
  child.stdin.on("error", (error) => { if (!limited && !aborted) { failure ??= error; stop(); } });
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => { stderr = (stderr + chunk).slice(-16_384); });

  const append = (text: string) => {
    rawText += text;
    const sanitized = stripThinkingBlocks(rawText);
    if (!sanitized.startsWith(visibleText)) throw new Error("agy stream protocol: response changed");
    const fitted = fitOutput(sanitized, maxOutputTokens);
    const delta = fitted.slice(visibleText.length);
    if (delta) { visibleText = fitted; onText(delta); }
    if (fitted.length < sanitized.length || estimateTextTokens(fitted) >= maxOutputTokens) {
      limited = true;
      stop();
    }
  };
  const line = (value: string) => {
    if (!value.trim() || limited || aborted) return;
    const event = JSON.parse(value) as Record<string, unknown>;
    if (!event || typeof event.event !== "string") throw new Error("agy JSON protocol");
    if (resultSeen) throw new Error("agy protocol: duplicate result");
    if (event.event === "step_update") {
      const step = event.step_update as Record<string, unknown> | undefined;
      if (!step || typeof step !== "object") throw new Error("agy stream protocol");
      if (step.step_type === "agent_response" && typeof step.text_delta === "string") append(step.text_delta);
    } else if (event.event === "result") {
      resultSeen = true;
      const result = event.result as Record<string, unknown> | undefined;
      if (!result || result.status !== "SUCCESS" || result.finished_reason) {
        throw new Error(String(result?.error ?? result?.finished_reason ?? "agy result failed"));
      }
      if (typeof result.response !== "string") throw new Error("agy response protocol");
      // result.response repeats the streamed answer; only append missing suffix.
      if (!rawText) append(result.response);
      else if (result.response.startsWith(rawText)) append(result.response.slice(rawText.length));
      else if (result.response !== rawText) throw new Error("agy response protocol: final text differs");
    }
  };

  try {
    if (signal?.aborted) cancel();
    else child.stdin.end(JSON.stringify({ event: "user", message: { content: buildAgyPrompt(options.messages, options.system, maxOutputTokens) } }) + "\n");
    child.stdout.setEncoding("utf8");
    try {
      for await (const chunk of child.stdout) {
        if (failure || limited || aborted) break;
        bytes += Buffer.byteLength(chunk);
        if (bytes > 4_194_304) throw new Error("agy stream protocol: output too large");
        buffer += chunk;
        let newline: number;
        while ((newline = buffer.indexOf("\n")) >= 0) {
          line(buffer.slice(0, newline));
          buffer = buffer.slice(newline + 1);
        }
        if (buffer.length > 1_048_576) throw new Error("agy JSON protocol: line too large");
        if (limited || aborted) break;
      }
      if (buffer.trim() && !limited && !aborted && !failure) line(buffer);
    } catch (error) {
      failure ??= error instanceof Error ? error : new Error(String(error));
      stop();
    }
    const code = await completion;
    if (aborted) return { text: visibleText, finishReason: "abort" as const };
    if (limited) return { text: visibleText, finishReason: "length" as const };
    if (failure) throw failure;
    if (code !== 0) throw new Error(stderr || `agy exited ${code}`);
    if (!resultSeen || !visibleText.trim()) throw new Error(stderr || "agy stream missing response/result");
    return { text: visibleText, finishReason: "stop" as const };
  } finally {
    clearTimeout(timer);
    if (killTimer) clearTimeout(killTimer);
    signal?.removeEventListener("abort", cancel);
    // The language server can outlive the CLI leader and keep pipes open.
    killTree(true);
    await rm(cwd, { recursive: true, force: true });
  }
}
