import {
  Bean,
  BeanExists,
  BeanFailed,
  BeanNotFound,
  type BeanChanges,
  type NewBean,
  type Usage,
} from "@beans/contracts";
import { Context, Effect, Layer, Schema } from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";
import { readUsage, runTurn } from "./claude.ts";
import { Containers } from "./containers.ts";

const toJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

export class Beans extends Context.Service<
  Beans,
  {
    create(input: typeof NewBean.Type): Effect.Effect<Bean, BeanExists>;
    update(input: typeof BeanChanges.Type): Effect.Effect<Bean, BeanNotFound | BeanExists>;
    readonly list: Effect.Effect<ReadonlyArray<Bean>>;
    open(bean: string): Effect.Effect<{ container: string }, BeanNotFound | BeanFailed>;
    send(bean: string, text: string): Effect.Effect<string, BeanNotFound | BeanFailed>;
    usage(bean: string): Effect.Effect<Usage, BeanNotFound | BeanFailed>;
  }
>()("@beans/host/beans") {
  static readonly layer = Layer.effect(
    Beans,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const random = yield* SecureRandom.SecureRandom;
      const containers = yield* Containers;
      const columns = sql.literal(
        "name, shape, color, instructions, provider, model, effort, created_at AS createdAt",
      );
      const decodeBeans = Schema.decodeUnknownEffect(Schema.Array(Bean));

      const find = Effect.fn("Beans.find")(function* (name: string) {
        const [bean] = yield* sql`SELECT ${columns} FROM beans WHERE name = ${name}`.pipe(
          Effect.flatMap(decodeBeans),
          Effect.orDie,
        );
        return bean ?? (yield* new BeanNotFound({ bean: name }));
      });

      const mustBeFree = Effect.fn("Beans.mustBeFree")(function* (name: string) {
        const [taken] = yield* sql`SELECT 1 FROM beans WHERE name = ${name}`.pipe(Effect.orDie);
        if (taken) return yield* new BeanExists({ bean: name });
      });

      const chatOf = Effect.fn("Beans.chatOf")(function* (bean: string) {
        const [chat] = yield* sql<{ id: string; sessionId: string | null }>`
          SELECT id, session_id AS sessionId FROM chats WHERE bean = ${bean}
        `.pipe(Effect.orDie);
        return chat ?? (yield* new BeanNotFound({ bean }));
      });

      return Beans.of({
        create: Effect.fn("Beans.create")(function* (input) {
          yield* mustBeFree(input.name);
          const chatId = yield* random.uuidV4();
          yield* sql
            .withTransaction(
              sql`INSERT INTO beans ${sql.insert(input)}`.pipe(
                Effect.andThen(sql`INSERT INTO chats (id, bean) VALUES (${chatId}, ${input.name})`),
              ),
            )
            .pipe(Effect.orDie);
          return yield* find(input.name).pipe(Effect.orDie);
        }),

        update: Effect.fn("Beans.update")(function* ({ bean, ...changes }) {
          yield* find(bean);
          const renamed = changes.name !== undefined && changes.name !== bean;
          if (renamed) yield* mustBeFree(changes.name!);
          if (Object.keys(changes).length > 0) {
            yield* sql
              .withTransaction(
                Effect.gen(function* () {
                  yield* sql`PRAGMA defer_foreign_keys = ON`;
                  yield* sql`UPDATE beans SET ${sql.update(changes)} WHERE name = ${bean}`;
                  if (renamed)
                    yield* sql`UPDATE chats SET bean = ${changes.name!} WHERE bean = ${bean}`;
                }),
              )
              .pipe(Effect.orDie);
          }
          return yield* find(changes.name ?? bean).pipe(Effect.orDie);
        }),

        list: sql`SELECT ${columns} FROM beans ORDER BY name`.pipe(
          Effect.flatMap(decodeBeans),
          Effect.orDie,
        ),

        open: Effect.fn("Beans.open")(function* (bean: string) {
          const chat = yield* chatOf(bean);
          return { container: yield* containers.ensure(chat.id) };
        }),

        send: Effect.fn("Beans.send")(function* (bean: string, text: string) {
          const settings = yield* find(bean);
          const chat = yield* chatOf(bean);
          yield* containers.ensure(chat.id);
          const [message] = yield* sql<{ id: number }>`
            INSERT INTO messages (chat_id, role, text) VALUES (${chat.id}, 'user', ${text}) RETURNING id
          `.pipe(Effect.orDie);
          const turn = yield* runTurn(
            containers.spawnClaude(chat.id),
            settings,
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
          return turn.reply;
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
