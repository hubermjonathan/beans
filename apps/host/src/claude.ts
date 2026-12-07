import {
  query,
  type Options,
  type SDKMessage,
  type SDKUserMessage,
  type SpawnedProcess,
  type SpawnOptions,
} from "@anthropic-ai/claude-agent-sdk";
import { type Bean, BeanFailed, Usage } from "@beans/contracts";
import { Effect, Option, Stream } from "effect";
import { chatHome } from "./containers.ts";

type Spawn = (options: SpawnOptions) => SpawnedProcess;

const failure = (cause: unknown) =>
  new BeanFailed({ message: cause instanceof Error ? cause.message : String(cause) });

const options = (spawn: Spawn): Options => ({
  cwd: chatHome,
  env: {},
  spawnClaudeCodeProcess: spawn,
  permissionMode: "bypassPermissions",
  allowDangerouslySkipPermissions: true,
});

const session = (prompt: string | AsyncIterable<SDKUserMessage>, options: Options) =>
  Effect.acquireRelease(
    Effect.sync(() => query({ prompt, options })),
    (session) => Effect.sync(() => session.close()),
  );

export const runTurn = Effect.fn("runTurn")(function* (
  spawn: Spawn,
  bean: Bean,
  resume: string | null,
  prompt: string,
  record: (message: SDKMessage) => Effect.Effect<void>,
) {
  const turn = yield* session(prompt, {
    ...options(spawn),
    systemPrompt: {
      type: "preset",
      preset: "claude_code",
      append: bean.instructions,
      snapshot: false,
    },
    ...(bean.model === "default" ? {} : { model: bean.model }),
    ...(bean.effort === "default" ? {} : { effort: bean.effort }),
    ...(resume === null ? {} : { resume }),
  });
  const result = yield* Stream.fromAsyncIterable(turn, failure).pipe(
    Stream.tap(record),
    Stream.filter((message) => message.type === "result"),
    Stream.runLast,
  );
  if (Option.isNone(result)) {
    return yield* new BeanFailed({ message: "The turn ended without a result" });
  }
  const { value } = result;
  if (value.subtype !== "success") {
    return yield* new BeanFailed({ message: value.errors.join("; ") || value.subtype });
  }
  return { sessionId: value.session_id, reply: value.result };
}, Effect.scoped);

const waitForever: AsyncIterable<SDKUserMessage> = {
  [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => {}) }),
};

const usageWindow = (
  window: { utilization: number | null; resets_at: string | null } | null | undefined,
) => (window ? { utilization: window.utilization, resetsAt: window.resets_at } : null);

export const readUsage = Effect.fn("readUsage")(function* (spawn: Spawn) {
  const probe = yield* session(waitForever, options(spawn));
  const usage = yield* Effect.tryPromise({
    try: () =>
      probe.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }),
    catch: failure,
  });
  return new Usage({
    fiveHour: usageWindow(usage.rate_limits?.five_hour),
    sevenDay: usageWindow(usage.rate_limits?.seven_day),
  });
}, Effect.scoped);
