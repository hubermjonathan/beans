import {
  query,
  type Options,
  type Query,
  type SDKMessage,
  type SDKUserMessage,
  type SpawnedProcess,
  type SpawnOptions,
} from "@anthropic-ai/claude-agent-sdk";
import { type Bean, BeanFailed } from "@beans/contracts";
import { type Cause, Effect, Option, Queue, Stream } from "effect";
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

const session = (prompt: AsyncIterable<SDKUserMessage>, options: Options) =>
  Effect.acquireRelease(
    Effect.sync(() => query({ prompt, options })),
    (session) => Effect.sync(() => session.close()),
  );

const contextOf = (message: SDKMessage) => {
  if (message.type === "system" && message.subtype === "compact_boundary") {
    return message.compact_metadata.post_tokens;
  }
  if (message.type !== "assistant" || message.parent_tool_use_id !== null) return undefined;
  const usage = message.message.usage;
  return (
    usage.input_tokens +
    (usage.cache_creation_input_tokens ?? 0) +
    (usage.cache_read_input_tokens ?? 0) +
    usage.output_tokens
  );
};

const weekly = (session: Query) =>
  Effect.tryPromise({
    try: () =>
      session.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }),
    catch: failure,
  }).pipe(
    Effect.map(({ rate_limits, session: spent }) => {
      const week = rate_limits?.seven_day;
      const used = week?.utilization_precise ?? week?.utilization;
      return used == null || !week?.resets_at
        ? null
        : { used, resetsAt: week.resets_at, spent: spent.total_cost_usd };
    }),
    Effect.orElseSucceed(() => null),
  );

export const runTurn = Effect.fn("runTurn")(function* (
  spawn: Spawn,
  bean: Bean,
  resume: string | null,
  input: Queue.Queue<string, Cause.Done>,
  first: string,
  record: (message: SDKMessage) => Effect.Effect<void>,
) {
  const prompts = Stream.fromQueue(input).pipe(
    Stream.map((text): SDKUserMessage => ({
      type: "user",
      message: { role: "user", content: text },
      parent_tool_use_id: null,
    })),
    Stream.toAsyncIterable,
  );
  const turn = yield* session(prompts, {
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
  const before = yield* weekly(turn);
  yield* Queue.offer(input, first);
  let after = before;
  let contextTokens: number | undefined;
  const result = yield* Stream.fromAsyncIterable(turn, failure).pipe(
    Stream.tap(record),
    Stream.tap((message) =>
      Effect.sync(() => {
        contextTokens = contextOf(message) ?? contextTokens;
      }),
    ),
    Stream.filter((message) => message.type === "result"),
    Stream.tap(() =>
      Effect.gen(function* () {
        after = (yield* weekly(turn)) ?? after;
        yield* Queue.end(input);
      }),
    ),
    Stream.runLast,
  );
  if (Option.isNone(result)) {
    return yield* new BeanFailed({ message: "The turn ended without a result" });
  }
  const { value } = result;
  if (value.subtype !== "success") {
    return yield* new BeanFailed({ message: value.errors.join("; ") || value.subtype });
  }
  return {
    sessionId: value.session_id,
    reply: value.result,
    contextTokens,
    usage:
      before && after
        ? {
            before: before.used,
            after: after.used,
            resetsAt: after.resetsAt,
            cost: value.total_cost_usd - before.spent,
          }
        : null,
  };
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
  return {
    fiveHour: usageWindow(usage.rate_limits?.five_hour),
    sevenDay: usageWindow(usage.rate_limits?.seven_day),
  };
}, Effect.scoped);
