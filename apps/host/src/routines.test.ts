import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { RoutineNotFound } from "@beans/contracts";
import { Duration, Effect, Layer } from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";
import { Beans } from "./beans.ts";
import { Chats } from "./chats.ts";
import { Database } from "./db.ts";
import { Routines } from "./routines.ts";
import { NoContainers, TestHome } from "./testing.ts";

const ran: Array<string> = [];

const RecordingChats = Layer.succeed(Chats)({
  send: () => Effect.die("Routines don't send messages"),
  exclusive: () => Effect.die("Routines don't lock chats"),
  update: () => Effect.die("Routines don't change beans"),
  runRoutine: (bean, prompt) =>
    Effect.sync(() => ran.push(`${bean}: ${prompt}`)).pipe(Effect.as("")),
});

const Base = Beans.layer.pipe(
  Layer.provideMerge(
    Layer.mergeAll(RecordingChats, Database, NoContainers, SecureRandom.layerWebCrypto),
  ),
  Layer.provide(TestHome),
  Layer.provide(NodeServices.layer),
);

const TestRoutines = Routines.layer.pipe(Layer.provideMerge(Base));

describe("Routines", () => {
  it.effect("runs a routine in its bean's chat when its schedule comes up", () =>
    Effect.gen(function* () {
      const beans = yield* Beans;
      const routines = yield* Routines;
      yield* beans.create({ name: "budget" });
      const routine = yield* routines.create("budget", "3 * * * *", "Send the daily report");
      yield* TestClock.adjust(Duration.minutes(2));
      expect(ran).toEqual([]);
      yield* TestClock.adjust(Duration.minutes(1));
      expect(ran).toEqual(["budget: Send the daily report"]);
      expect(yield* routines.list("budget")).toEqual([routine]);
      yield* routines.remove(routine.id);
      expect(yield* routines.list("budget")).toEqual([]);
      expect(yield* Effect.flip(routines.remove(routine.id))).toBeInstanceOf(RoutineNotFound);
    }).pipe(Effect.provide(TestRoutines)),
  );

  it.effect("doesn't run a routine for the minute the host starts in", () =>
    Effect.gen(function* () {
      ran.length = 0;
      const beans = yield* Beans;
      yield* beans.create({ name: "budget" });
      const chat = yield* beans.chat("budget");
      yield* (yield* SqlClient.SqlClient)`
        INSERT INTO routines (id, chat_id, schedule, prompt)
        VALUES ('hourly', ${chat.id}, '0 * * * *', 'Send the hourly report')
      `;
      yield* Layer.build(Routines.layer);
      yield* TestClock.adjust(Duration.seconds(30));
      expect(ran).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(Base)),
  );
});
