// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
import type { SpawnedProcess, SpawnOptions } from "@anthropic-ai/claude-agent-sdk";
import { BeanFailed } from "@beans/contracts";
import { Clock, Context, Duration, Effect, Layer, Schedule, type Scope, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { colimaProfile, dockerEnv } from "./config.ts";

export const chatHome = "/home/node";
const image = "beans/bean";
const imageDirectory = `${import.meta.dirname}/../../../images/bean`;
const idleLimit = Duration.minutes(30);
const initAndSleep = 2;

export const containerName = (chatId: string) => `beans-chat-${chatId}`;
export const sharedVolume = (beanId: string) => `beans-bean-${beanId}`;
export const loginsAndCaches = [".claude", ".claude.json", ".codex", ".cache", ".config", ".npm"];

export class Containers extends Context.Service<
  Containers,
  {
    ensure(chat: {
      readonly id: string;
      readonly beanId: string;
    }): Effect.Effect<string, BeanFailed>;
    spawnClaude(chatId: string): (options: SpawnOptions) => SpawnedProcess;
    spawnCodex(
      chatId: string,
    ): Effect.Effect<ChildProcessSpawner.ChildProcessHandle, BeanFailed, Scope.Scope>;
    stop(chatId: string): Effect.Effect<void, BeanFailed>;
    copyVolume(
      volume: string,
      to: string,
      leaveOut: ReadonlyArray<string>,
    ): Effect.Effect<void, BeanFailed>;
    remove(names: ReadonlyArray<string>): Effect.Effect<void, BeanFailed>;
  }
>()("@beans/host/containers") {
  static readonly layer = Layer.effect(
    Containers,
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const env = yield* dockerEnv;
      const profile = yield* colimaProfile;

      const run = Effect.fn("run")(
        function* (command: string, args: ReadonlyArray<string>) {
          const handle = yield* spawner.spawn(
            ChildProcess.make(command, args, { env, extendEnv: true }),
          );
          const [stdout, stderr, code] = yield* Effect.all(
            [
              Stream.mkString(Stream.decodeText(handle.stdout)),
              Stream.mkString(Stream.decodeText(handle.stderr)),
              handle.exitCode,
            ],
            { concurrency: "unbounded" },
          );
          if (code !== 0) {
            return yield* new BeanFailed({
              message: `${command} ${args[0]} failed: ${stderr.trim()}`,
            });
          }
          return stdout.trim();
        },
        Effect.scoped,
        Effect.catchTag("PlatformError", (cause) =>
          Effect.fail(new BeanFailed({ message: cause.message })),
        ),
      );
      const docker = (...args: ReadonlyArray<string>) => run("docker", args);

      yield* run("colima", ["status", profile]).pipe(
        Effect.catch(() =>
          run("colima", [
            "start",
            profile,
            "--cpu=4",
            "--memory=8",
            "--disk=100",
            "--activate=false",
          ]),
        ),
      );
      yield* docker("build", "--tag", image, imageDirectory);

      const lines = (output: string) => output.split("\n").filter(Boolean);
      const idleSince = new Map<string, number>();
      const stopIdle = Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const running = lines(
          yield* docker("ps", "--filter", "label=beans.chat", "--format", "{{.Names}}"),
        );
        for (const name of running) {
          const processes = (yield* docker("top", name)).split("\n").length - 1;
          const since = processes > initAndSleep ? now : (idleSince.get(name) ?? now);
          idleSince.set(name, since);
          if (now - since >= Duration.toMillis(idleLimit)) {
            yield* docker("stop", name);
            idleSince.delete(name);
          }
        }
      });
      yield* stopIdle.pipe(
        Effect.catch((error) => Effect.logWarning("Stopping idle containers failed", error)),
        Effect.repeat(Schedule.spaced(Duration.minutes(1))),
        Effect.forkScoped,
      );

      return Containers.of({
        ensure: Effect.fn("Containers.ensure")(function* (chat) {
          const name = containerName(chat.id);
          idleSince.delete(name);
          if ((yield* docker("ps", "--quiet", "--filter", `name=^${name}$`)) === "") {
            yield* docker("rm", "--force", name).pipe(Effect.ignore);
            yield* docker(
              "run",
              "--detach",
              "--init",
              `--name=${name}`,
              `--label=beans.chat=${chat.id}`,
              "--memory=1536m",
              `--volume=${name}:${chatHome}`,
              `--volume=${sharedVolume(chat.beanId)}:${chatHome}/shared`,
              image,
            );
          }
          return name;
        }),
        stop: Effect.fn("Containers.stop")((chatId: string) =>
          docker("stop", "--time=1", containerName(chatId)).pipe(Effect.asVoid),
        ),

        spawnClaude: (chatId) => (options) => {
          const names = Object.keys(options.env).filter((name) => options.env[name] !== undefined);
          return NodeChildProcess.spawn(
            "docker",
            [
              "exec",
              "--interactive",
              `--workdir=${options.cwd ?? chatHome}`,
              ...names.map((name) => `--env=${name}`),
              containerName(chatId),
              "claude",
              ...options.args,
            ],
            {
              env: { ...process.env, ...env, ...options.env },
              stdio: ["pipe", "pipe", "inherit"],
              signal: options.signal,
            },
          );
        },

        spawnCodex: Effect.fn("Containers.spawnCodex")(
          (chatId: string) =>
            spawner.spawn(
              ChildProcess.make(
                "docker",
                ["exec", "--interactive", containerName(chatId), "codex", "app-server"],
                { env, extendEnv: true },
              ),
            ),
          Effect.mapError((cause) => new BeanFailed({ message: cause.message })),
        ),

        copyVolume: Effect.fn("Containers.copyVolume")(
          (volume: string, to: string, leaveOut: ReadonlyArray<string>) =>
            run("bash", [
              "-c",
              'set -o pipefail; volumes=$(docker volume ls --quiet) || exit 1; grep -qxF "$1" <<< "$volumes" || exit 0; mkdir -p "$2" && docker run --rm --volume="$1:/from:ro" --entrypoint=tar "$3" -C /from "${@:4}" -cf - . | tar -xf - -C "$2"',
              "bash",
              volume,
              to,
              image,
              ...leaveOut.map((path) => `--exclude=./${path}`),
            ]).pipe(Effect.asVoid),
        ),

        remove: Effect.fn("Containers.remove")(function* (names) {
          for (const name of names) {
            yield* docker("rm", "--force", name).pipe(Effect.ignore);
            yield* docker("volume", "rm", "--force", name);
          }
        }),
      });
    }),
  );
}
