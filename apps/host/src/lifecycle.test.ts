import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { BeanNotFound } from "@beans/contracts";
import { Effect, FileSystem, Layer } from "effect";
import { SecureRandom } from "effect/crypto";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { SqlClient } from "effect/sql";
import { Beans } from "./beans.ts";
import { Chats } from "./chats.ts";
import { Database } from "./db.ts";
import { Lifecycle } from "./lifecycle.ts";
import { NoContainers, TestHome } from "./testing.ts";

const TestLifecycle = Lifecycle.layer.pipe(
  Layer.provideMerge(Chats.layer),
  Layer.provideMerge(Beans.layer),
  Layer.provideMerge(Database),
  Layer.provide([NoContainers, SecureRandom.layerWebCrypto]),
  Layer.provide(TestHome),
  Layer.provideMerge(NodeServices.layer),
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
});
