import * as NodeOS from "node:os";
import { describe, expect, it } from "@effect/vitest";
import { ConfigProvider, Effect } from "effect";
import { beansHome } from "./config.ts";

describe("beansHome", () => {
  it.effect("defaults to ~/.beans", () =>
    Effect.gen(function* () {
      const home = yield* beansHome.parse(ConfigProvider.fromUnknown({}));
      expect(home).toBe(`${NodeOS.homedir()}/.beans`);
    }),
  );

  it.effect("uses BEANS_HOME when set", () =>
    Effect.gen(function* () {
      const home = yield* beansHome.parse(ConfigProvider.fromUnknown({ BEANS_HOME: "/tmp/beans" }));
      expect(home).toBe("/tmp/beans");
    }),
  );
});
