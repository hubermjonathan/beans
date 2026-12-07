import { type BeanNotFound, Routine, RoutineNotFound } from "@beans/contracts";
import { Context, Cron, DateTime, Effect, Layer, Schedule, Schema } from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";
import { Beans } from "./beans.ts";
import { Chats } from "./chats.ts";

export class Routines extends Context.Service<
  Routines,
  {
    create(bean: string, schedule: string, prompt: string): Effect.Effect<Routine, BeanNotFound>;
    list(bean: string): Effect.Effect<ReadonlyArray<Routine>, BeanNotFound>;
    remove(id: string): Effect.Effect<void, RoutineNotFound>;
  }
>()("@beans/host/routines") {
  static readonly layer = Layer.effect(
    Routines,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const random = yield* SecureRandom.SecureRandom;
      const beans = yield* Beans;
      const chats = yield* Chats;
      const zone = DateTime.zoneMakeLocal();

      const select = (bean: string | null) =>
        sql`
          SELECT routines.id, chats.bean, schedule, prompt, routines.created_at AS createdAt
          FROM routines JOIN chats ON chats.id = routines.chat_id
          WHERE ${bean} IS NULL OR chats.bean = ${bean}
          ORDER BY routines.created_at
        `.pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(Routine))), Effect.orDie);

      yield* Effect.gen(function* () {
        const minute = DateTime.startOf(yield* DateTime.now, "minute");
        for (const routine of yield* select(null)) {
          if (Cron.match(Cron.parseUnsafe(routine.schedule, zone), minute)) {
            yield* chats.runRoutine(routine.bean, routine.prompt).pipe(
              Effect.catch((error) => Effect.logWarning(`Routine ${routine.id} failed`, error)),
              Effect.forkScoped,
            );
          }
        }
      }).pipe(Effect.schedule(Schedule.cron("* * * * *")), Effect.forkScoped);

      return Routines.of({
        create: Effect.fn("Routines.create")(function* (bean, schedule, prompt) {
          const chat = yield* beans.chat(bean);
          const id = yield* random.uuidV4();
          yield* sql`
            INSERT INTO routines (id, chat_id, schedule, prompt)
            VALUES (${id}, ${chat.id}, ${schedule}, ${prompt})
          `.pipe(Effect.orDie);
          return (yield* select(bean)).find((routine) => routine.id === id)!;
        }),

        list: Effect.fn("Routines.list")(function* (bean) {
          yield* beans.chat(bean);
          return yield* select(bean);
        }),

        remove: Effect.fn("Routines.remove")(function* (id) {
          const [removed] = yield* sql`DELETE FROM routines WHERE id = ${id} RETURNING id`.pipe(
            Effect.orDie,
          );
          if (!removed) return yield* new RoutineNotFound({ id });
        }),
      });
    }),
  );
}
