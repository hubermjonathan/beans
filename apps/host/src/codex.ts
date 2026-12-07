import { type Bean, BeanFailed } from "@beans/contracts";
import {
  type Cause,
  Context,
  DateTime,
  Effect,
  Layer,
  Queue,
  Result,
  Schema,
  type Scope,
  Stream,
} from "effect";
import * as CodexClient from "effect-codex-app-server/client";
import type * as CodexError from "effect-codex-app-server/errors";
import { Base64 } from "effect/encoding";
import type * as Codex from "effect-codex-app-server/schema";
import type { ChildProcessSpawner } from "effect/process";
import { chatHome } from "./containers.ts";

type Spawn = Effect.Effect<ChildProcessSpawner.ChildProcessHandle, BeanFailed, Scope.Scope>;
type Client = CodexClient.CodexAppServerClient["Service"];
type Turn = Codex.V2TurnCompletedNotification["turn"];
type Window = Codex.V2GetAccountRateLimitsResponse__RateLimitWindow | null | undefined;
type Event =
  | { readonly kind: "message"; readonly text: string }
  | { readonly kind: "completed"; readonly turn: Turn }
  | { readonly kind: "inputEnded" };

const memoryFile = "/etc/claude-code/CLAUDE.md";
const compaction = "compaction";

const asBeanFailed = Effect.mapError((error: CodexError.CodexAppServerError | BeanFailed) =>
  Schema.is(BeanFailed)(error) ? error : new BeanFailed({ message: error.message }),
);

const connect = Effect.fn("codex.connect")(function* (spawn: Spawn, bean: string) {
  const context = yield* Layer.build(CodexClient.layerChildProcess(yield* spawn));
  const client = Context.get(context, CodexClient.CodexAppServerClient);
  yield* client.request("initialize", {
    clientInfo: { name: "beans", title: "Beans", version: "0.0.0" },
    capabilities: { experimentalApi: true },
  });
  yield* client.notify("initialized", undefined);
  const { account, requiresOpenaiAuth } = yield* client.request("account/read", {});
  if (account == null && requiresOpenaiAuth) {
    return yield* new BeanFailed({
      message: `${bean} isn't signed in to Codex. Run \`beans sign-in ${bean}\`.`,
    });
  }
  return client;
});

const read = (client: Client, path: string) =>
  client.request("fs/readFile", { path }).pipe(
    Effect.map(({ dataBase64 }) => Result.getOrElse(Base64.decodeString(dataBase64), () => "")),
    Effect.orElseSucceed(() => ""),
  );

const instructions = Effect.fn("codex.instructions")(function* (client: Client, bean: Bean) {
  const memory = yield* Effect.forEach((yield* read(client, memoryFile)).split("\n"), (line) =>
    line.startsWith("@~/") ? read(client, `${chatHome}/${line.slice(3)}`) : Effect.succeed(line),
  );
  return [memory.join("\n"), bean.instructions].filter((part) => part.trim() !== "").join("\n\n");
});

const usageWindow = (window: Window) =>
  window
    ? {
        utilization: window.usedPercent,
        resetsAt:
          window.resetsAt == null
            ? null
            : DateTime.formatIso(DateTime.makeUnsafe(window.resetsAt * 1000)),
      }
    : null;

const limits = (client: Client) =>
  client.request("account/rateLimits/read", null).pipe(
    Effect.map(({ rateLimits }) => {
      const windows = [rateLimits.primary, rateLimits.secondary];
      const lasting = (minutes: number) =>
        usageWindow(windows.find((window) => window?.windowDurationMins === minutes));
      return { fiveHour: lasting(5 * 60), sevenDay: lasting(7 * 24 * 60) };
    }),
  );

const weekly = (client: Client) =>
  limits(client).pipe(
    Effect.map(({ sevenDay }) =>
      sevenDay?.resetsAt ? { used: sevenDay.utilization, resetsAt: sevenDay.resetsAt } : null,
    ),
    Effect.orElseSucceed(() => null),
  );

const text = (value: string): Codex.V2TurnStartParams["input"] => [
  { type: "text", text: value, text_elements: [] },
];

export const runTurn = Effect.fn("codex.runTurn")(
  function* (
    spawn: Spawn,
    bean: Bean,
    resume: string | null,
    input: Queue.Queue<string, Cause.Done>,
    first: string,
    record: (event: { readonly type: string }) => Effect.Effect<void>,
  ) {
    const client = yield* connect(spawn, bean.name);
    const events = yield* Queue.unbounded<Event>();
    let reply = "";
    let contextTokens: number | undefined;
    let cost = 0;
    yield* client.raw.notifications.pipe(
      Stream.runForEach((notification) => record({ ...notification, type: notification.method })),
      Effect.forkScoped,
    );
    yield* client.handleServerNotification("turn/completed", ({ turn }) =>
      Queue.offer(events, { kind: "completed", turn }),
    );
    yield* client.handleServerNotification("item/completed", ({ item }) =>
      Effect.sync(() => {
        if (item.type === "agentMessage") reply = item.text;
      }),
    );
    yield* client.handleServerNotification("thread/tokenUsage/updated", ({ tokenUsage }) =>
      Effect.sync(() => {
        contextTokens = tokenUsage.last.totalTokens;
        cost += tokenUsage.last.totalTokens;
      }),
    );

    const settings = {
      cwd: chatHome,
      approvalPolicy: "never",
      sandbox: "danger-full-access",
      developerInstructions: yield* instructions(client, bean),
      ...(bean.model === "default" ? {} : { model: bean.model }),
    } as const;
    const { thread } =
      resume === null
        ? yield* client.request("thread/start", settings)
        : yield* client.request("thread/resume", { ...settings, threadId: resume });

    const start = (message: string) =>
      message === "/compact"
        ? client
            .request("thread/compact/start", { threadId: thread.id })
            .pipe(Effect.as(compaction))
        : client
            .request("turn/start", {
              threadId: thread.id,
              input: text(message),
              ...(bean.effort === "default" ? {} : { effort: bean.effort }),
            })
            .pipe(Effect.map(({ turn }) => turn.id));

    const before = yield* weekly(client);
    let active: string | null = yield* start(first);
    let inputOpen = true;
    let last: Turn | undefined;
    yield* Stream.fromQueue(input).pipe(
      Stream.runForEach((message) => Queue.offer(events, { kind: "message", text: message })),
      Effect.andThen(Queue.offer(events, { kind: "inputEnded" })),
      Effect.forkScoped,
    );
    while (active !== null || inputOpen) {
      const event: Event = yield* Queue.take(events);
      if (event.kind === "inputEnded") {
        inputOpen = false;
      } else if (event.kind === "message") {
        const running: string | null = active;
        active =
          running === null
            ? yield* start(event.text)
            : yield* client
                .request("turn/steer", {
                  threadId: thread.id,
                  expectedTurnId: running,
                  input: text(event.text),
                })
                .pipe(
                  Effect.as(running),
                  Effect.catch(() => start(event.text)),
                );
      } else if (event.turn.id === active || active === compaction) {
        active = null;
        last = event.turn;
        yield* Queue.end(input);
      }
    }
    if (last?.status !== "completed") {
      return yield* new BeanFailed({
        message: last?.error?.message ?? `The turn ended as ${last?.status ?? "unknown"}`,
      });
    }
    const after = yield* weekly(client);
    return {
      sessionId: thread.id,
      reply,
      contextTokens,
      usage:
        before && after
          ? { before: before.used, after: after.used, resetsAt: after.resetsAt, cost }
          : null,
    };
  },
  asBeanFailed,
  Effect.scoped,
);

export const readUsage = Effect.fn("codex.readUsage")(
  function* (spawn: Spawn, bean: string) {
    return yield* limits(yield* connect(spawn, bean));
  },
  asBeanFailed,
  Effect.scoped,
);
