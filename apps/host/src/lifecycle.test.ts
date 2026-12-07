import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { BeanFailed, BeanNotFound } from "@beans/contracts";
import { DateTime, Effect, FileSystem, Layer } from "effect";
import { SecureRandom } from "effect/crypto";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { SqlClient } from "effect/sql";
import { Beans } from "./beans.ts";
import { Chats } from "./chats.ts";
import { beansHome } from "./config.ts";
import { Containers } from "./containers.ts";
import { Database } from "./db.ts";
import { Lifecycle } from "./lifecycle.ts";
import { NoContainers, TestHome } from "./testing.ts";

const lifecycleWith = (containers: Layer.Layer<Containers>) =>
  Lifecycle.layer.pipe(
    Layer.provideMerge(Chats.layer),
    Layer.provideMerge(Beans.layer),
    Layer.provideMerge(Database),
    Layer.provide([containers, SecureRandom.layerWebCrypto]),
    Layer.provideMerge(TestHome),
    Layer.provideMerge(NodeServices.layer),
  );

const TestLifecycle = lifecycleWith(NoContainers);

const FailingCopies = Layer.effect(
  Containers,
  Effect.gen(function* () {
    return Containers.of({
      ...(yield* Containers),
      copyVolume: Effect.fn("FailingCopies.copyVolume")(() =>
        Effect.fail(new BeanFailed({ message: "copy failed" })),
      ),
    });
  }),
).pipe(Layer.provide(NoContainers));

const today = DateTime.now.pipe(
  Effect.map((now) =>
    DateTime.formatIsoZoned(DateTime.setZone(now, DateTime.zoneMakeLocal())).slice(0, 10),
  ),
);

describe("Lifecycle", () => {
  it.effect("archives a deleted bean's messages and frees its name", () =>
    Effect.gen(function* () {
      const beans = yield* Beans;
      const lifecycle = yield* Lifecycle;
      const fs = yield* FileSystem.FileSystem;
      const sql = yield* SqlClient.SqlClient;
      yield* beans.create({ name: "budget", color: "lime" });
      const chat = yield* beans.chat("budget");
      yield* sql`INSERT INTO messages (chat_id, role, text) VALUES (${chat.id}, 'user', 'hello')`;
      yield* sql`
        INSERT INTO turns (chat_id, provider, started_at, ended_at, used_before, used_after, resets_at, cost)
        VALUES (${chat.id}, 'claude', '2026-01-01T00:00:00.000Z', '2026-01-01T00:01:00.000Z', 1, 2,
          '2026-01-08T00:00:00.000Z', 0.1)
      `;
      const { archive } = yield* lifecycle.remove("budget");
      expect(yield* fs.readFileString(`${archive}/bean.json`)).toContain('"color": "lime"');
      expect(yield* fs.readFileString(`${archive}/chats/${chat.id}/messages.json`)).toContain(
        '"text": "hello"',
      );
      expect(yield* beans.list).toEqual([]);
      yield* beans.create({ name: "budget" });
      expect(yield* Effect.flip(lifecycle.remove("nobody"))).toBeInstanceOf(BeanNotFound);
      yield* (yield* ChildProcessSpawner.ChildProcessSpawner).exitCode(
        ChildProcess.make("chmod", ["-R", "u+w", archive]),
      );
    }).pipe(Effect.provide(TestLifecycle)),
  );

  it.effect("keeps the newest 14 dated backups", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const backups = `${yield* beansHome}/backups`;
      for (let day = 1; day <= 15; day++) {
        yield* fs.makeDirectory(`${backups}/1960-01-${String(day).padStart(2, "0")}`, {
          recursive: true,
        });
      }
      yield* fs.makeDirectory(`${backups}/notes`);
      yield* fs.makeDirectory(`${backups}/1960-01-01.partial`);
      const { path } = yield* (yield* Lifecycle).backup;
      const left = (yield* fs.readDirectory(backups)).toSorted();
      expect(left).toHaveLength(15);
      expect(left).not.toContain("1960-01-01.partial");
      expect(left).not.toContain("1960-01-01");
      expect(left).not.toContain("1960-01-02");
      expect(left).toContain("notes");
      expect(path).toBe(`${backups}/${yield* today}`);
      expect(yield* fs.exists(`${path}/beans.db`)).toBe(true);
    }).pipe(Effect.provide(TestLifecycle)),
  );

  it.effect("keeps the day's earlier backup when a backup fails", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const day = `${yield* beansHome}/backups/${yield* today}`;
      yield* fs.makeDirectory(day, { recursive: true });
      yield* fs.writeFileString(`${day}/beans.db`, "earlier");
      yield* (yield* Beans).create({ name: "dev" });
      expect(yield* Effect.flip((yield* Lifecycle).backup)).toBeInstanceOf(BeanFailed);
      expect(yield* fs.readFileString(`${day}/beans.db`)).toBe("earlier");
      expect(yield* fs.exists(`${day}.partial`)).toBe(false);
    }).pipe(Effect.provide(lifecycleWith(FailingCopies))),
  );

  it.effect("runs one backup at a time", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const backup = (yield* Lifecycle).backup;
      const [first, second] = yield* Effect.all([backup, backup], { concurrency: 2 });
      expect(second).toEqual(first);
      expect(yield* fs.exists(`${first.path}/beans.db`)).toBe(true);
      expect(yield* fs.exists(`${first.path}.partial`)).toBe(false);
    }).pipe(Effect.provide(TestLifecycle)),
  );

  it.effect("leaves no archive when a delete fails", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      yield* (yield* Beans).create({ name: "dev" });
      expect(yield* Effect.flip((yield* Lifecycle).remove("dev"))).toBeInstanceOf(BeanFailed);
      expect(yield* fs.readDirectory(`${yield* beansHome}/archive`)).toEqual([]);
      expect((yield* (yield* Beans).list).map((bean) => bean.name)).toEqual(["dev"]);
    }).pipe(Effect.provide(lifecycleWith(FailingCopies))),
  );
});
