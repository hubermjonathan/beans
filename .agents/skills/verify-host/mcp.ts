// Talks to `beans mcp` over stdio as an MCP client.
// Usage: node .agents/skills/verify-host/mcp.ts                lists every tool and its input schema
//        node .agents/skills/verify-host/mcp.ts '[["Tool", {}]]' calls each tool in order
import * as NodeChildProcess from "node:child_process";
import * as NodeReadline from "node:readline";

interface Reply {
  readonly id: number;
  readonly result?: { readonly tools?: ReadonlyArray<{ name: string; inputSchema: unknown }> };
  readonly error?: unknown;
}

const calls: ReadonlyArray<[string, unknown]> = JSON.parse(process.argv[2] ?? "[]");
const server = NodeChildProcess.spawn("node", ["apps/host/src/bin.ts", "mcp"], {
  cwd: `${import.meta.dirname}/../../..`,
  stdio: ["pipe", "pipe", "inherit"],
});
const waiting = new Map<number, (reply: Reply) => void>();
NodeReadline.createInterface({ input: server.stdout }).on("line", (line) => {
  const reply: Reply = JSON.parse(line);
  waiting.get(reply.id)?.(reply);
});

let lastId = 0;
const send = (message: object) =>
  server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
const request = (method: string, params: unknown) =>
  new Promise<Reply>((resolve) => {
    lastId += 1;
    waiting.set(lastId, resolve);
    send({ id: lastId, method, params });
  });

await request("initialize", {
  protocolVersion: "2025-06-18",
  capabilities: {},
  clientInfo: { name: "verify-host", version: "0" },
});
send({ method: "notifications/initialized" });
if (calls.length === 0) {
  for (const tool of (await request("tools/list", {})).result?.tools ?? []) {
    console.log(tool.name, JSON.stringify(tool.inputSchema));
  }
}
for (const [name, args] of calls) {
  const reply = await request("tools/call", { name, arguments: args });
  console.log(name, JSON.stringify(args), "->", JSON.stringify(reply.result ?? reply.error));
}
server.kill();
