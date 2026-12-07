// Sends one raw RPC to a running host, past the CLI's own checks, and prints every reply.
// Usage: node .agents/skills/verify-host/rpc.ts <Tag> ['<payload json>']
import * as NodeFs from "node:fs";
import * as NodeOs from "node:os";

const [tag, payload = "null"] = process.argv.slice(2);
const home = process.env.BEANS_HOME ?? `${NodeOs.homedir()}/.beans`;
const port = process.env.BEANS_PORT ?? "7171";
const tokenFile = `${home}/cli-token`;
const token = NodeFs.existsSync(tokenFile) ? NodeFs.readFileSync(tokenFile, "utf8").trim() : "";

const socket = new WebSocket(`ws://127.0.0.1:${port}/rpc`);
socket.addEventListener("open", () =>
  socket.send(
    JSON.stringify({
      _tag: "Request",
      id: "1",
      tag,
      payload: JSON.parse(payload),
      headers: token ? [["authorization", `Bearer ${token}`]] : [],
    }),
  ),
);
socket.addEventListener("message", (event) => {
  const text = token ? String(event.data).replaceAll(token, "<token>") : String(event.data);
  console.log(text);
  if (text.includes('"Exit"')) socket.close();
});
socket.addEventListener("close", () => process.exit(0));
socket.addEventListener("error", () => {
  console.log(`Nothing answers on port ${port}`);
  process.exit(1);
});
setTimeout(() => {
  console.log("The host didn't answer within 60 seconds");
  process.exit(1);
}, 60_000);
