import { spawn } from "node:child_process";

const scenario = process.argv[2];
const args = process.argv.slice(3);
const flag = (name) => args[args.indexOf(name) + 1];
const event = (value) => process.stdout.write(JSON.stringify(value) + "\n");
const delta = (text, extra = {}) => event({ event: "step_update", step_update: {
  step_type: "agent_response", state: "ACTIVE", text_delta: text, ...extra,
} });
const result = (response, extra = {}) => event({ event: "result", result: { status: "SUCCESS", response, ...extra } });
if (flag("--model") !== "gemini-3.8-flash" || flag("--effort") !== "low" || args.includes("--continue")) process.exit(12);
if (!JSON.parse(flag("--settings")).permissions.deny.includes("command(*)")) process.exit(13);

let input = "";
for await (const chunk of process.stdin) input += chunk;
const prompt = JSON.parse(input).message.content;
switch (scenario) {
  case "chunks": {
    const answer = "Xin chào Việt Nam 🇻🇳!";
    const output = Buffer.from([
      JSON.stringify({ event: "init", init: { model: "gemini-3.8-flash-low" } }),
      JSON.stringify({ event: "step_update", step_update: { step_type: "thinking", text_delta: "Bí mật" } }),
      JSON.stringify({ event: "step_update", step_update: { step_type: "agent_response", text_delta: answer.slice(0, 8) } }),
      JSON.stringify({ event: "step_update", step_update: { step_type: "agent_response", state: "DONE", text_delta: answer.slice(8) } }),
      JSON.stringify({ event: "result", result: { status: "SUCCESS", response: answer, usage: { output_tokens: 500000, thinking_tokens: 499999 } } }),
    ].join("\n")); // Deliberately no final newline.
    for (let i = 0; i < output.length; i += 3) {
      process.stdout.write(output.subarray(i, i + 3));
      await new Promise((resolve) => setImmediate(resolve));
    }
    break;
  }
  case "thinking":
    for (const text of ["<th", "ink>private", "</think>", "<thinking>more", "</thinking>", "Câu trả lời"]) delta(text);
    result("<think>private</think><thinking>more</thinking>Câu trả lời");
    break;
  case "final-only": result("Chỉ có kết quả cuối."); break;
  case "suffix": delta("Xin "); result("Xin chào!"); break;
  case "inspect": result(JSON.stringify({ args, prompt, cwd: process.cwd(), env: process.env })); break;
  case "budget": delta("😀 Tiếng Việt rất dài. ".repeat(1000)); setInterval(() => {}, 1000); break;
  case "auth": result("", { status: "ERROR", error: "You are not logged into Antigravity" }); process.exitCode = 3; break;
  case "quota": process.stderr.write("RESOURCE_EXHAUSTED quota 429"); process.exitCode = 3; break;
  case "model": result("", { status: "ERROR", error: "invalid model selection" }); break;
  case "invalid": process.stdout.write("not json\n"); break;
  case "duplicate": result("Hello"); result("Hello"); break;
  case "truncated": delta("Partial"); result("Partial", { finished_reason: "print_timeout" }); break;
  case "missing-result": delta("Partial"); break;
  case "empty": result(""); break;
  case "hang": setInterval(() => {}, 1000); break;
  case "tree": {
    const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "inherit" });
    delta(String(child.pid));
    setInterval(() => {}, 1000);
    break;
  }
  default: throw new Error("Unknown fake CLI scenario");
}
