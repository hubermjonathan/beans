import {
  type Bean,
  BeanAsleep,
  type BeanChanges,
  type BeanExists,
  BeanFailed,
  type BeanNotFound,
} from "@beans/contracts";
import {
  type Cause,
  Context,
  DateTime,
  Deferred,
  Duration,
  Effect,
  Exit,
  Layer,
  Queue,
  Schedule,
  Schema,
  Semaphore,
} from "effect";
import { SqlClient } from "effect/sql";
import { Beans, type Chat } from "./beans.ts";
import * as claude from "./claude.ts";
import * as codex from "./codex.ts";
import { Containers } from "./containers.ts";

const turnLimit = Duration.minutes(30);
const compactBeforeTurnAbove = 160_000;
const compactWhenIdleAbove = 100_000;
const idleBeforeCompaction = Duration.minutes(30);
const saveMemory =
  "Your context is about to be compacted or cleared. Save anything from this conversation that's worth keeping to memory now. Reply with only: saved";

const toJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

type Role = "user" | "routine" | "host";

interface Live {
  readonly input: Queue.Queue<string, Cause.Done>;
  readonly reply: Deferred.Deferred<string, BeanFailed>;
}

export class Chats extends Context.Service<
  Chats,
  {
    send(
      bean: string,
      text: string,
      queue: boolean,
    ): Effect.Effect<string, BeanNotFound | BeanFailed | BeanAsleep>;
    runRoutine(
      bean: string,
      prompt: string,
    ): Effect.Effect<string, BeanNotFound | BeanFailed | BeanAsleep>;
    exclusive<A, E>(
      bean: string,
      use: (chat: Chat) => Effect.Effect<A, E>,
    ): Effect.Effect<A, E | BeanNotFound>;
    update(changes: typeof BeanChanges.Type): Effect.Effect<Bean, BeanNotFound | BeanExists>;
  }
>()("@beans/host/chats") {
  static readonly layer = Layer.effect(
    Chats,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const beans = yield* Beans;
      const containers = yield* Containers;
      const live = new Map<string, Live>();
      const locks = new Map<string, Semaphore.Semaphore>();
      const lockOf = (chatId: string) => {
        const lock = locks.get(chatId) ?? Semaphore.makeUnsafe(1);
        locks.set(chatId, lock);
        return lock;
      };

      const addMessage = (chatId: string, role: Role | "bean", text: string) =>
        sql<{ id: number }>`
          INSERT INTO messages (chat_id, role, text) VALUES (${chatId}, ${role}, ${text}) RETURNING id
        `.pipe(
          Effect.map(([row]) => row!.id),
          Effect.orDie,
        );

      const sessionOf = (chatId: string) =>
        sql<{ sessionId: string | null }>`
          SELECT session_id AS sessionId FROM chats WHERE id = ${chatId}
        `.pipe(
          Effect.map(([row]) => row?.sessionId ?? null),
          Effect.orDie,
        );

      const turn = Effect.fn("Chats.turn")(function* (chat: Chat, role: Role, text: string) {
        const startedAt = DateTime.formatIso(yield* DateTime.now);
        const messageId = yield* addMessage(chat.id, role, text);
        yield* containers.ensure(chat);
        const current: Live = {
          input: yield* Queue.unbounded<string, Cause.Done>(),
          reply: yield* Deferred.make<string, BeanFailed>(),
        };
        if (role !== "host") live.set(chat.id, current);
        const record = Effect.fn("Chats.record")(function* (event: { readonly type: string }) {
          yield* sql`
            INSERT INTO turn_events (message_id, type, payload)
            VALUES (${messageId}, ${event.type}, ${yield* toJson(event)})
          `;
        }, Effect.orDie);
        const args = [chat.bean, yield* sessionOf(chat.id), current.input, text, record] as const;
        const result = yield* (
          chat.bean.provider === "codex"
            ? codex.runTurn(containers.spawnCodex(chat.id), ...args)
            : claude.runTurn(containers.spawnClaude(chat.id), ...args)
        ).pipe(
          Effect.timeoutOrElse({
            duration: turnLimit,
            orElse: () =>
              containers
                .stop(chat.id)
                .pipe(
                  Effect.andThen(
                    Effect.fail(new BeanFailed({ message: "The turn stopped after 30 minutes" })),
                  ),
                ),
          }),
          Effect.onExit((exit) =>
            Deferred.done(
              current.reply,
              Exit.map(exit, (done) => done.reply),
            ),
          ),
          Effect.ensuring(Effect.sync(() => live.delete(chat.id))),
        );
        yield* sql`
          UPDATE chats SET session_id = ${result.sessionId},
            context_tokens = ${result.contextTokens ?? 0},
            last_turn_at = strftime('%Y-%m-%dT%H:%M:%fZ')
          WHERE id = ${chat.id}
        `.pipe(Effect.orDie);
        if (result.usage) {
          const { before, after, resetsAt, cost } = result.usage;
          yield* sql`
            INSERT INTO turns (chat_id, provider, started_at, ended_at, used_before, used_after, resets_at, cost)
            VALUES (${chat.id}, ${chat.bean.provider}, ${startedAt}, ${DateTime.formatIso(yield* DateTime.now)}, ${before},
              ${after}, ${DateTime.formatIso(DateTime.makeUnsafe(resetsAt))}, ${cost})
          `.pipe(Effect.orDie);
        }
        yield* addMessage(chat.id, role === "host" ? "host" : "bean", result.reply);
        return result.reply;
      });

      const compact = Effect.fn("Chats.compact")(function* (chat: Chat) {
        yield* turn(chat, "host", saveMemory);
        yield* turn(chat, "host", "/compact");
      });

      const contextOf = (chatId: string) =>
        sql<{
          tokens: number;
        }>`SELECT context_tokens AS tokens FROM chats WHERE id = ${chatId}`.pipe(
          Effect.map(([row]) => row?.tokens ?? 0),
          Effect.orDie,
        );

      const idleSince = `-${Duration.toMinutes(idleBeforeCompaction)} minutes`;
      const idleAndLarge = (chatId: string | null) => sql<{ bean: string }>`
        SELECT bean FROM chats
        WHERE context_tokens > ${compactWhenIdleAbove}
          AND last_turn_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ${idleSince})
          AND (${chatId} IS NULL OR id = ${chatId})
      `;

      yield* Effect.gen(function* () {
        for (const { bean } of yield* idleAndLarge(null)) {
          const chat = yield* beans.chat(bean);
          yield* lockOf(chat.id).withPermits(1)(
            Effect.gen(function* () {
              if ((yield* idleAndLarge(chat.id)).length > 0) yield* compact(chat);
            }),
          );
        }
      }).pipe(
        Effect.catch((error) => Effect.logWarning("Compacting idle chats failed", error)),
        Effect.repeat(Schedule.spaced(Duration.minutes(1))),
        Effect.forkScoped,
      );

      const exclusive = <A, E>(bean: string, use: (chat: Chat) => Effect.Effect<A, E>) =>
        beans
          .chat(bean)
          .pipe(
            Effect.flatMap((chat) =>
              lockOf(chat.id).withPermits(1)(Effect.flatMap(beans.chat(bean), use)),
            ),
          );

      const queued = (bean: string, role: Role, text: string) =>
        exclusive(bean, (chat) =>
          Effect.gen(function* () {
            const { share, until } = yield* beans.share(chat.bean.name);
            if (until !== null && share >= chat.bean.cap) {
              return yield* new BeanAsleep({ bean: chat.bean.name, until });
            }
            if ((yield* contextOf(chat.id)) > compactBeforeTurnAbove) yield* compact(chat);
            return yield* turn(chat, role, text);
          }),
        );

      return Chats.of({
        send: Effect.fn("Chats.send")(function* (bean: string, text: string, queue: boolean) {
          const chat = yield* beans.chat(bean);
          const running = live.get(chat.id);
          if (running && !queue && (yield* Queue.offer(running.input, text))) {
            yield* addMessage(chat.id, "user", text);
            return yield* Deferred.await(running.reply);
          }
          return yield* queued(bean, "user", text);
        }),

        runRoutine: Effect.fn("Chats.runRoutine")((bean: string, prompt: string) =>
          queued(bean, "routine", prompt),
        ),

        exclusive,

        update: Effect.fn("Chats.update")(function* (changes: typeof BeanChanges.Type) {
          const { provider } = changes;
          if (provider === undefined) return yield* beans.update(changes);
          return yield* exclusive(changes.bean, (chat) =>
            Effect.gen(function* () {
              if (chat.bean.provider !== provider) {
                if ((yield* sessionOf(chat.id)) !== null) {
                  yield* turn(chat, "host", saveMemory).pipe(
                    Effect.catch((error) =>
                      Effect.logWarning(`${chat.bean.name} couldn't save memory`, error),
                    ),
                  );
                }
                yield* sql`UPDATE chats SET session_id = NULL, context_tokens = 0 WHERE id = ${chat.id}`.pipe(
                  Effect.orDie,
                );
              }
              return yield* beans.update(changes);
            }),
          );
        }),
      });
    }),
  );
}
