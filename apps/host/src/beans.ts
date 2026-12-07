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
import { readUsage } from "./claude.ts";
import { Containers } from "./containers.ts";

export interface Chat {
  readonly id: string;
  readonly beanId: string;
  readonly bean: Bean;
}

export class Beans extends Context.Service<
  Beans,
  {
    create(input: typeof NewBean.Type): Effect.Effect<Bean, BeanExists>;
    update(input: typeof BeanChanges.Type): Effect.Effect<Bean, BeanNotFound | BeanExists>;
    readonly list: Effect.Effect<ReadonlyArray<Bean>>;
    open(bean: string): Effect.Effect<{ container: string }, BeanNotFound | BeanFailed>;
    chat(bean: string): Effect.Effect<Chat, BeanNotFound>;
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

      const chat = Effect.fn("Beans.chat")(function* (name: string) {
        const bean = yield* find(name);
        const [row] = yield* sql<{ id: string; beanId: string }>`
          SELECT chats.id, beans.id AS beanId FROM chats JOIN beans ON beans.name = chats.bean
          WHERE chats.bean = ${name}
        `.pipe(Effect.orDie);
        return { ...row!, bean };
      });

      return Beans.of({
        create: Effect.fn("Beans.create")(function* (input) {
          yield* mustBeFree(input.name);
          const chatId = yield* random.uuidV4();
          const id = yield* random.uuidV4();
          yield* sql
            .withTransaction(
              sql`INSERT INTO beans ${sql.insert({ ...input, id })}`.pipe(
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
          return { container: yield* containers.ensure(yield* chat(bean)) };
        }),

        chat,

        usage: Effect.fn("Beans.usage")(function* (bean: string) {
          const found = yield* chat(bean);
          yield* containers.ensure(found);
          return yield* readUsage(containers.spawnClaude(found.id));
        }),
      });
    }),
  );
}
