import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { BeanExists, BeanNotFound } from "@beans/contracts";
import { Effect, Layer } from "effect";
import { SecureRandom } from "effect/crypto";
import { Beans } from "./beans.ts";
import { containerName, Containers } from "./containers.ts";
import { Database } from "./db.ts";
import { TestHome } from "./testing.ts";

const NoContainers = Layer.succeed(Containers)({
  ensure: (chat) => Effect.succeed(containerName(chat.id)),
  stop: () => Effect.void,
  spawnClaude: () => {
    throw new Error("Unit tests don't run claude");
  },
});

const TestBeans = Beans.layer.pipe(
  Layer.provide([Database, NoContainers, SecureRandom.layerWebCrypto]),
  Layer.provide(TestHome),
  Layer.provide(NodeServices.layer),
);

describe("Beans", () => {
  it.effect("creates, lists, and opens beans", () =>
    Effect.gen(function* () {
      const beans = yield* Beans;
      yield* beans.create({ name: "dev" });
      expect((yield* beans.list).map((bean) => bean.name)).toEqual(["dev"]);
      expect(yield* Effect.flip(beans.create({ name: "dev" }))).toBeInstanceOf(BeanExists);
      expect((yield* beans.open("dev")).container).toMatch(/^beans-chat-[0-9a-f-]{36}$/);
      expect(yield* Effect.flip(beans.open("nobody"))).toBeInstanceOf(BeanNotFound);
    }).pipe(Effect.provide(TestBeans)),
  );

  it.effect("changes settings and renames a bean with its chat", () =>
    Effect.gen(function* () {
      const beans = yield* Beans;
      yield* beans.create({ name: "dev", color: "lime" });
      yield* beans.create({ name: "budget" });
      const updated = yield* beans.update({ bean: "dev", name: "code", effort: "high" });
      expect(updated).toMatchObject({
        name: "code",
        color: "lime",
        effort: "high",
        model: "default",
      });
      expect((yield* beans.open("code")).container).toMatch(/^beans-chat-/);
      expect(yield* Effect.flip(beans.update({ bean: "code", name: "budget" }))).toBeInstanceOf(
        BeanExists,
      );
      expect(yield* Effect.flip(beans.update({ bean: "dev" }))).toBeInstanceOf(BeanNotFound);
    }).pipe(Effect.provide(TestBeans)),
  );
});
