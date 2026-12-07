import { ConfigProvider, Effect, FileSystem, Layer } from "effect";
import { containerName, Containers } from "./containers.ts";

export const TestHome = Layer.unwrap(
  Effect.gen(function* () {
    const home = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
    return ConfigProvider.layer(ConfigProvider.fromUnknown({ BEANS_HOME: home }));
  }),
);

export const NoContainers = Layer.succeed(Containers)({
  ensure: Effect.fn("NoContainers.ensure")((chat) => Effect.succeed(containerName(chat.id))),
  stop: Effect.fn("NoContainers.stop")(() => Effect.void),
  copyVolume: Effect.fn("NoContainers.copyVolume")(() => Effect.void),
  remove: Effect.fn("NoContainers.remove")(() => Effect.void),
  spawnClaude: () => {
    throw new Error("Unit tests don't run claude");
  },
  spawnCodex: Effect.fn("NoContainers.spawnCodex")(() =>
    Effect.die(new Error("Unit tests don't run codex")),
  ),
});
