import { spawnSync } from "node:child_process";

// Run in a fresh process/container after OAuth to verify persisted credentials.
const models = spawnSync("agy", ["models"], { encoding: "utf8", timeout: 120_000 });
if (models.error || models.status !== 0) {
  console.error("Không đọc được danh sách model. Hãy đăng nhập agy trong container.");
  process.exit(1);
}
if (!/gemini-3\.8-flash-low|Gemini 3\.8 Flash\s*\(Low\)/i.test(models.stdout)) {
  console.error("Tài khoản chưa có Gemini 3.8 Flash (Low). Không chuyển sang model khác.");
  process.exit(1);
}
const reply = spawnSync("agy", [
  "--input-format", "stream-json", "--output-format", "stream-json",
  "--model", "gemini-3.8-flash", "--effort", "low", "--disable-slash-commands",
  "--settings", JSON.stringify({ toolPermission: "strict", permissions: { deny: [
    "read_file(*)", "write_file(*)", "command(*)", "read_url(*)", "execute_url(*)", "mcp(*)",
  ] } }),
], {
  input: JSON.stringify({ event: "user", message: { content: "Reply with exactly OK. Do not use tools." } }) + "\n",
  encoding: "utf8", timeout: 120_000,
});
try {
  const events = reply.stdout.trim().split("\n").map((line) => JSON.parse(line));
  const result = events.find((event) => event.event === "result")?.result;
  if (reply.error || reply.status !== 0 || result?.status !== "SUCCESS" || result.finished_reason || result.response.trim() !== "OK") throw new Error();
  console.log("agy sẵn sàng: Gemini 3.8 Flash · Low; thông tin đăng nhập đã được lưu.");
} catch {
  console.error("Gọi model thất bại. Kiểm tra đăng nhập, quota và kết nối của container.");
  process.exit(1);
}
