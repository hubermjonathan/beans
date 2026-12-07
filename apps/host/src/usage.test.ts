import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { BeanAsleep } from "@beans/contracts";
import { Effect, Layer } from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";
import { Beans } from "./beans.ts";
import { Chats } from "./chats.ts";
import { Database } from "./db.ts";
import { NoContainers, TestHome } from "./testing.ts";

const TestChats = Chats.layer.pipe(
  Layer.provideMerge(Beans.layer),
  Layer.provideMerge(Database),
  Layer.provide([NoContainers, SecureRandom.layerWebCrypto]),
  Layer.provide(TestHome),
  Layer.provide(NodeServices.layer),
);

const resets = "2999-01-01T00:00:00.000Z";

describe("usage", () => {
  it.effect(
    "splits overlapping turns of one provider by cost and puts a bean at its cap to sleep",
    () =>
      Effect.gen(function* () {
        const beans = yield* Beans;
        const chats = yield* Chats;
        const sql = yield* SqlClient.SqlClient;
        yield* beans.create({ name: "dev" });
        yield* beans.create({ name: "budget", cap: 5 });
        const turn = (
          bean: string,
          start: string,
          end: string,
          before: number,
          after: number,
          cost: number,
          provider = "claude",
        ) =>
          Effect.flatMap(
            beans.chat(bean),
            (chat) => sql`
            INSERT INTO turns (chat_id, provider, started_at, ended_at, used_before, used_after, resets_at, cost)
            VALUES (${chat.id}, ${provider}, ${start}, ${end}, ${before}, ${after}, ${resets}, ${cost})
          `,
          );
        yield* turn("dev", "2998-12-28T10:00:00.000Z", "2998-12-28T10:10:00.000Z", 10, 16, 1);
        yield* turn("budget", "2998-12-28T10:05:00.000Z", "2998-12-28T10:20:00.000Z", 12, 20, 3);
        yield* turn("dev", "2998-12-01T10:00:00.000Z", "2998-12-01T10:10:00.000Z", 0, 50, 1);
        yield* turn(
          "budget",
          "2998-12-28T10:00:00.000Z",
          "2998-12-28T10:30:00.000Z",
          5,
          9,
          99,
          "codex",
        );
        expect(yield* beans.share("dev")).toEqual({ share: 1.5, until: resets });
        expect(yield* beans.share("budget")).toEqual({ share: 6, until: resets });
        expect(yield* Effect.flip(chats.send("budget", "hello", false))).toBeInstanceOf(BeanAsleep);
      }).pipe(Effect.provide(TestChats)),
  );

  it.effect("charges each rise in weekly use once when a reading is stale", () =>
    Effect.gen(function* () {
      const beans = yield* Beans;
      const sql = yield* SqlClient.SqlClient;
      yield* beans.create({ name: "steady" });
      const chat = yield* beans.chat("steady");
      const turn = (start: string, end: string, before: number, after: number) => sql`
        INSERT INTO turns (chat_id, provider, started_at, ended_at, used_before, used_after, resets_at, cost)
        VALUES (${chat.id}, 'claude', ${start}, ${end}, ${before}, ${after}, ${resets}, 1)
      `;
      yield* turn("2998-12-28T10:00:00.000Z", "2998-12-28T10:01:00.000Z", 36.8, 37);
      yield* turn("2998-12-28T10:02:00.000Z", "2998-12-28T10:03:00.000Z", 36.8, 37);
      yield* turn("2998-12-28T10:04:00.000Z", "2998-12-28T10:05:00.000Z", 36.8, 37.5);
      expect((yield* beans.share("steady")).share).toBeCloseTo(0.7);
    }).pipe(Effect.provide(TestChats)),
  );

  it.effect("splits a rise evenly among overlapping turns that cost nothing", () =>
    Effect.gen(function* () {
      const beans = yield* Beans;
      const sql = yield* SqlClient.SqlClient;
      for (const name of ["free", "also-free"]) {
        yield* beans.create({ name });
        const chat = yield* beans.chat(name);
        yield* sql`
          INSERT INTO turns (chat_id, provider, started_at, ended_at, used_before, used_after, resets_at, cost)
          VALUES (${chat.id}, 'claude', '2998-12-28T10:00:00.000Z', '2998-12-28T10:01:00.000Z',
            36.8, 37, ${resets}, 0)
        `;
      }
      expect((yield* beans.share("free")).share).toBeCloseTo(0.1);
      expect((yield* beans.share("also-free")).share).toBeCloseTo(0.1);
    }).pipe(Effect.provide(TestChats)),
  );
});
