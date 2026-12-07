import {
  Bean,
  BeanExists,
  BeanFailed,
  BeanNotFound,
  type BeanChanges,
  type NewBean,
  type Provider,
  Usage,
} from "@beans/contracts";
import { Context, Effect, Layer, Schema } from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";
import * as claude from "./claude.ts";
import * as codex from "./codex.ts";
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
    open(
      bean: string,
    ): Effect.Effect<
      { container: string; provider: typeof Provider.Type },
      BeanNotFound | BeanFailed
    >;
    chat(bean: string): Effect.Effect<Chat, BeanNotFound>;
    usage(bean: string): Effect.Effect<Usage, BeanNotFound | BeanFailed>;
    share(bean: string): Effect.Effect<{ readonly share: number; readonly until: string | null }>;
  }
>()("@beans/host/beans") {
  static readonly layer = Layer.effect(
    Beans,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const random = yield* SecureRandom.SecureRandom;
      const containers = yield* Containers;
      const columns = sql.literal(
        "name, shape, color, instructions, provider, model, effort, cap, created_at AS createdAt",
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

      const share = (bean: string) =>
        sql<{ share: number; until: string | null }>`
          WITH latest AS (
            SELECT MAX(resets_at) AS resets_at FROM turns
            WHERE provider = (SELECT provider FROM beans WHERE name = ${bean})
          ),
          week AS (
            SELECT turns.* FROM turns, latest
            WHERE turns.provider = (SELECT provider FROM beans WHERE name = ${bean})
              AND turns.started_at >= strftime('%Y-%m-%dT%H:%M:%fZ', latest.resets_at, '-7 days')
              AND latest.resets_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
          ),
          rises AS (
            SELECT t.id, MAX(0, t.used_after - MAX(t.used_before, COALESCE(
              (SELECT MAX(p.used_after) FROM week p WHERE p.ended_at <= t.started_at),
              t.used_before
            ))) AS rise
            FROM week t
          ),
          overlaps AS (
            SELECT a.id, SUM(b.cost) AS cost, COUNT(*) AS turns
            FROM week a JOIN week b ON b.started_at < a.ended_at AND b.ended_at > a.started_at
            GROUP BY a.id
          )
          SELECT COALESCE(SUM(
            rises.rise
              * CASE WHEN overlaps.cost > 0 THEN t.cost / overlaps.cost ELSE 1.0 / overlaps.turns END
          ), 0) AS share, (SELECT resets_at FROM latest) AS until
          FROM week t
          JOIN rises ON rises.id = t.id
          JOIN overlaps ON overlaps.id = t.id
          WHERE t.chat_id IN (SELECT id FROM chats WHERE bean = ${bean})
        `.pipe(
          Effect.map(([row]) => row!),
          Effect.orDie,
        );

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
          const found = yield* chat(bean);
          return { container: yield* containers.ensure(found), provider: found.bean.provider };
        }),

        chat,

        usage: Effect.fn("Beans.usage")(function* (bean: string) {
          const found = yield* chat(bean);
          yield* containers.ensure(found);
          const account = yield* found.bean.provider === "codex"
            ? codex.readUsage(containers.spawnCodex(found.id), bean)
            : claude.readUsage(containers.spawnClaude(found.id));
          return new Usage({ ...account, share: (yield* share(bean)).share, cap: found.bean.cap });
        }),

        share,
      });
    }),
  );
}
