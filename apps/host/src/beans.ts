import { Bean, BeanExists, BeanFailed, BeanNotFound, type Usage } from "@beans/contracts";
import { Context, Effect, Layer, Schema } from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";
import { readUsage, runTurn } from "./claude.ts";
import { Containers } from "./containers.ts";

const toJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

export class Beans extends Context.Service<
  Beans,
  {
    create(name: string): Effect.Effect<Bean, BeanExists>;
    readonly list: Effect.Effect<ReadonlyArray<Bean>>;
    open(bean: string): Effect.Effect<{ container: string }, BeanNotFound | BeanFailed>;
    send(bean: string, text: string): Effect.Effect<{ reply: string }, BeanNotFound | BeanFailed>;
    usage(bean: string): Effect.Effect<Usage, BeanNotFound | BeanFailed>;
  }
>()("@beans/host/beans") {
  static readonly layer = Layer.effect(
    Beans,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const random = yield* SecureRandom.SecureRandom;
      const containers = yield* Containers;

      const chatOf = Effect.fn("Beans.chatOf")(function* (bean: string) {
        const [chat] = yield* sql<{ id: string; sessionId: string | null }>`
          SELECT id, session_id AS sessionId FROM chats WHERE bean = ${bean}
        `.pipe(Effect.orDie);
        return chat ?? (yield* new BeanNotFound({ bean }));
      });

      return Beans.of({
        create: Effect.fn("Beans.create")(function* (name: string) {
          const [existing] = yield* sql`SELECT 1 FROM beans WHERE name = ${name}`.pipe(
            Effect.orDie,
          );
          if (existing) return yield* new BeanExists({ bean: name });
          const chatId = yield* random.uuidV4();
          const [bean] = yield* sql
            .withTransaction(
              sql<Bean>`
                INSERT INTO beans (name) VALUES (${name}) RETURNING name, created_at AS createdAt
              `.pipe(Effect.tap(sql`INSERT INTO chats (id, bean) VALUES (${chatId}, ${name})`)),
            )
            .pipe(Effect.orDie);
          return new Bean(bean!);
        }),

        list: sql<Bean>`SELECT name, created_at AS createdAt FROM beans ORDER BY name`.pipe(
          Effect.map((rows) => rows.map((row) => new Bean(row))),
          Effect.orDie,
        ),

        open: Effect.fn("Beans.open")(function* (bean: string) {
          const chat = yield* chatOf(bean);
          return { container: yield* containers.ensure(chat.id) };
        }),

        send: Effect.fn("Beans.send")(function* (bean: string, text: string) {
          const chat = yield* chatOf(bean);
          yield* containers.ensure(chat.id);
          const [message] = yield* sql<{ id: number }>`
            INSERT INTO messages (chat_id, role, text) VALUES (${chat.id}, 'user', ${text}) RETURNING id
          `.pipe(Effect.orDie);
          const turn = yield* runTurn(
            containers.spawnClaude(chat.id),
            chat.sessionId,
            text,
            Effect.fn("Beans.recordEvent")(function* (event) {
              yield* sql`
                INSERT INTO turn_events (message_id, type, payload)
                VALUES (${message!.id}, ${event.type}, ${yield* toJson(event)})
              `;
            }, Effect.orDie),
          );
          yield* sql`UPDATE chats SET session_id = ${turn.sessionId} WHERE id = ${chat.id}`.pipe(
            Effect.andThen(
              sql`INSERT INTO messages (chat_id, role, text) VALUES (${chat.id}, 'bean', ${turn.reply})`,
            ),
            Effect.orDie,
          );
          return { reply: turn.reply };
        }),

        usage: Effect.fn("Beans.usage")(function* (bean: string) {
          const chat = yield* chatOf(bean);
          yield* containers.ensure(chat.id);
          return yield* readUsage(containers.spawnClaude(chat.id));
        }),
      });
    }),
  );
}
