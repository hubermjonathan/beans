import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { Unauthorized } from "@beans/contracts";
import { Duration, Effect, FileSystem, Layer } from "effect";
import { Digest, SecureRandom } from "effect/crypto";
import { TestClock } from "effect/testing";
import { cliTokenFile } from "./config.ts";
import { Database } from "./db.ts";
import { Devices } from "./devices.ts";
import { TestHome } from "./testing.ts";

const TestDevices = Devices.layer.pipe(
  Layer.provide([Database, SecureRandom.layerWebCrypto, Digest.layerWebCrypto]),
  Layer.provideMerge(TestHome),
  Layer.provideMerge(NodeServices.layer),
);

describe("Devices", () => {
  it.effect("pairs a device once per code and signs it out when removed", () =>
    Effect.gen(function* () {
      const devices = yield* Devices;
      const { code } = yield* devices.createCode;
      const token = yield* devices.pair(code.toLowerCase(), "Jon's iPhone");
      yield* devices.authenticate(token);
      expect(yield* Effect.flip(devices.pair(code, "Another phone"))).toBeInstanceOf(Unauthorized);
      const phone = (yield* devices.list).find((device) => device.label === "Jon's iPhone")!;
      yield* devices.remove(phone.id);
      expect(yield* Effect.flip(devices.authenticate(token))).toBeInstanceOf(Unauthorized);
    }).pipe(Effect.provide(TestDevices)),
  );

  it.effect("rejects a code after 10 minutes", () =>
    Effect.gen(function* () {
      const devices = yield* Devices;
      const { code } = yield* devices.createCode;
      yield* TestClock.adjust(Duration.minutes(10));
      expect(yield* Effect.flip(devices.pair(code, "Late phone"))).toBeInstanceOf(Unauthorized);
    }).pipe(Effect.provide(TestDevices)),
  );

  it.effect("lets the CLI in with the token file the host writes", () =>
    Effect.gen(function* () {
      const devices = yield* Devices;
      const token = yield* (yield* FileSystem.FileSystem).readFileString(yield* cliTokenFile);
      yield* devices.authenticate(token);
      expect(yield* Effect.flip(devices.authenticate("guess"))).toBeInstanceOf(Unauthorized);
    }).pipe(Effect.provide(TestDevices)),
  );
});
