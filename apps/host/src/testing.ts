import { ConfigProvider, Effect, FileSystem, Layer } from "effect";

export const TestHome = Layer.unwrap(
  Effect.gen(function* () {
    const home = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
    return ConfigProvider.layer(ConfigProvider.fromUnknown({ BEANS_HOME: home }));
  }),
);
