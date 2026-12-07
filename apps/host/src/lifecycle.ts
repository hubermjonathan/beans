import { BeanFailed, BeanNotFound } from "@beans/contracts";
import { Context, DateTime, Effect, FileSystem, Layer, Schedule, Schema, Semaphore } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { SqlClient } from "effect/sql";
import { Chats } from "./chats.ts";
import { beansHome } from "./config.ts";
import { containerName, Containers, loginsAndCaches, sharedVolume } from "./containers.ts";

const keptBackups = 14;
const backupDay = /^\d{4}-\d{2}-\d{2}$/;

const toJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown, { space: 2 }));

const asBeanFailed = <A, E extends { readonly message: string }, R>(
  effect: Effect.Effect<A, E | BeanFailed | BeanNotFound, R>,
) =>
  effect.pipe(
    Effect.mapError((error) =>
      Schema.is(BeanNotFound)(error) || Schema.is(BeanFailed)(error)
        ? error
        : new BeanFailed({ message: error.message }),
    ),
  );

export class Lifecycle extends Context.Service<
  Lifecycle,
  {
    remove(bean: string): Effect.Effect<{ archive: string }, BeanNotFound | BeanFailed>;
    readonly backup: Effect.Effect<{ path: string }, BeanFailed>;
  }
>()("@beans/host/lifecycle") {
  static readonly layer = Layer.effect(
    Lifecycle,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const fs = yield* FileSystem.FileSystem;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const chats = yield* Chats;
      const containers = yield* Containers;
      const home = yield* beansHome;

      const stamp = DateTime.now.pipe(
        Effect.map((now) =>
          DateTime.formatIsoZoned(DateTime.setZone(now, DateTime.zoneMakeLocal()))
            .slice(0, 19)
            .replaceAll(":", "-"),
        ),
      );

      const remove = Effect.fn("Lifecycle.remove")(function* (bean: string) {
        return yield* chats.exclusive(bean, (chat) =>
          Effect.gen(function* () {
            const archive = `${home}/archive/${bean}-${yield* stamp}`;
            const chatFolder = `${archive}/chats/${chat.id}`;
            yield* Effect.gen(function* () {
              yield* fs.makeDirectory(chatFolder, { recursive: true });
              yield* fs.writeFileString(`${archive}/bean.json`, yield* toJson(chat.bean));
              const messages = yield* sql`
                SELECT role, text, created_at AS createdAt FROM messages WHERE chat_id = ${chat.id}
                ORDER BY id
              `;
              yield* fs.writeFileString(`${chatFolder}/messages.json`, yield* toJson(messages));
              yield* containers.copyVolume(
                containerName(chat.id),
                `${chatFolder}/files`,
                loginsAndCaches,
              );
              yield* containers.copyVolume(sharedVolume(chat.beanId), `${archive}/shared`, []);
            }).pipe(
              Effect.onError(() => fs.remove(archive, { recursive: true }).pipe(Effect.ignore)),
            );
            yield* spawner.exitCode(ChildProcess.make("chmod", ["-R", "a-w", archive]));
            yield* containers.remove([containerName(chat.id), sharedVolume(chat.beanId)]);
            yield* sql.withTransaction(
              Effect.gen(function* () {
                yield* sql`
                  DELETE FROM turn_events
                  WHERE message_id IN (SELECT id FROM messages WHERE chat_id = ${chat.id})
                `;
                yield* sql`DELETE FROM messages WHERE chat_id = ${chat.id}`;
                yield* sql`DELETE FROM routines WHERE chat_id = ${chat.id}`;
                yield* sql`DELETE FROM turns WHERE chat_id = ${chat.id}`;
                yield* sql`DELETE FROM chats WHERE id = ${chat.id}`;
                yield* sql`DELETE FROM beans WHERE id = ${chat.beanId}`;
              }),
            );
            return { archive };
          }),
        );
      }, asBeanFailed);

      const backupLock = Semaphore.makeUnsafe(1);

      const backup = Effect.gen(function* () {
        const backups = `${home}/backups`;
        const path = `${backups}/${(yield* stamp).slice(0, 10)}`;
        const partial = `${path}.partial`;
        yield* fs.remove(partial, { recursive: true }).pipe(Effect.ignore);
        yield* Effect.gen(function* () {
          yield* fs.makeDirectory(`${partial}/volumes`, { recursive: true });
          yield* sql`VACUUM INTO ${`${partial}/beans.db`}`;
          const chats = yield* sql<{ chatId: string; beanId: string }>`
            SELECT chats.id AS chatId, beans.id AS beanId FROM chats JOIN beans ON beans.name = chats.bean
          `;
          const volumes = new Map(
            chats.flatMap(({ chatId, beanId }) => [
              [containerName(chatId), loginsAndCaches],
              [sharedVolume(beanId), []],
            ]),
          );
          for (const [volume, leaveOut] of volumes) {
            yield* containers.copyVolume(volume, `${partial}/volumes/${volume}`, leaveOut);
          }
        }).pipe(Effect.onError(() => fs.remove(partial, { recursive: true }).pipe(Effect.ignore)));
        yield* fs.remove(path, { recursive: true }).pipe(Effect.ignore);
        yield* fs.rename(partial, path);
        const entries = yield* fs.readDirectory(backups);
        const days = entries.filter((name) => backupDay.test(name)).toSorted();
        const stale = entries.filter((name) => name.endsWith(".partial"));
        for (const name of [...days.slice(0, -keptBackups), ...stale]) {
          yield* fs.remove(`${backups}/${name}`, { recursive: true });
        }
        return { path };
      }).pipe(
        Effect.mapError((error) =>
          Schema.is(BeanFailed)(error) ? error : new BeanFailed({ message: error.message }),
        ),
        backupLock.withPermits(1),
      );

      yield* backup.pipe(
        Effect.catchCause((cause) => Effect.logWarning("The nightly backup failed", cause)),
        Effect.schedule(Schedule.cron("0 3 * * *", DateTime.zoneMakeLocal())),
        Effect.forkScoped,
      );

      return Lifecycle.of({ remove, backup });
    }),
  );
}
