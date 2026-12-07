#!/usr/bin/env node
import { NodeRuntime, NodeServices, NodeSocket } from "@effect/platform-node";
import {
  BeanExists,
  BeanFailed,
  BeanName,
  BeanNotFound,
  BeansRpcs,
  type Usage,
} from "@beans/contracts";
import { Console, Effect, Layer, Schema } from "effect";
import { Argument, CliError, Command } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { RpcClient, RpcClientError, RpcSerialization } from "effect/rpc";
import { dockerEnv, hostPort } from "./config.ts";
import { Host } from "./host.ts";

const Protocol = Layer.unwrap(
  Effect.map(hostPort, (port) =>
    RpcClient.layerProtocolSocket().pipe(
      Layer.provide([
        NodeSocket.layerWebSocket(`ws://127.0.0.1:${port}/rpc`),
        RpcSerialization.layerJson,
      ]),
    ),
  ),
);

const client = RpcClient.make(BeansRpcs);

const withHost = <A, E>(use: (host: Effect.Success<typeof client>) => Effect.Effect<A, E>) =>
  client.pipe(Effect.flatMap(use), Effect.scoped, Effect.provide(Protocol));

const docker = Effect.fn("docker")(function* (args: ReadonlyArray<string>, interactive: boolean) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const stdio = interactive ? "inherit" : "ignore";
  return yield* spawner.exitCode(
    ChildProcess.make("docker", args, {
      env: yield* dockerEnv,
      extendEnv: true,
      stdin: stdio,
      stdout: stdio,
      stderr: stdio,
    }),
  );
});

const bean = Argument.String("bean");

const up = Command.make("up", {}, () => Layer.launch(Host));

const create = Command.make(
  "create",
  { name: Argument.String("name").pipe(Argument.withSchema(BeanName)) },
  ({ name }) =>
    withHost((host) => host.CreateBean({ name })).pipe(
      Effect.andThen((created) => Console.log(`Created ${created.name}`)),
    ),
);

const list = Command.make("list", {}, () =>
  withHost((host) => host.ListBeans()).pipe(
    Effect.andThen((beans) => Effect.forEach(beans, (each) => Console.log(each.name))),
  ),
);

const send = Command.make("send", { bean, text: Argument.String("text") }, ({ bean, text }) =>
  withHost((host) => host.SendMessage({ bean, text })).pipe(
    Effect.andThen(({ reply }) => Console.log(reply)),
  ),
);

const signIn = Command.make("sign-in", { bean }, ({ bean }) =>
  Effect.gen(function* () {
    const { container } = yield* withHost((host) => host.OpenChat({ bean }));
    if ((yield* docker(["exec", container, "claude", "auth", "status"], false)) === 0) {
      return yield* Console.log(`${bean} is signed in`);
    }
    const code = yield* docker(
      ["exec", "--interactive", "--tty", container, "claude", "auth", "login"],
      true,
    );
    if (code !== 0) return yield* new BeanFailed({ message: `Sign-in for ${bean} didn't finish` });
  }),
);

const shell = Command.make("shell", { bean }, ({ bean }) =>
  withHost((host) => host.OpenChat({ bean })).pipe(
    Effect.andThen(({ container }) =>
      docker(["exec", "--interactive", "--tty", container, "bash"], true),
    ),
  ),
);

const percent = (window: Usage["fiveHour"]) =>
  window?.utilization == null
    ? "unknown"
    : `${window.utilization}% used, resets ${window.resetsAt ?? "unknown"}`;

const usage = Command.make("usage", { bean }, ({ bean }) =>
  withHost((host) => host.GetUsage({ bean })).pipe(
    Effect.andThen(({ fiveHour, sevenDay }) =>
      Console.log(`5-hour: ${percent(fiveHour)}\nweekly: ${percent(sevenDay)}`),
    ),
  ),
);

Command.make("beans").pipe(
  Command.withSubcommands([
    up,
    Command.make("bean").pipe(Command.withSubcommands([create, list])),
    Command.make("chat").pipe(Command.withSubcommands([send])),
    signIn,
    shell,
    usage,
  ]),
  Command.run({ version: "0.0.0" }),
  Effect.tapError((error) =>
    CliError.isCliError(error)
      ? Effect.void
      : Console.error(
          Schema.is(BeanExists)(error)
            ? `A bean named ${error.bean} already exists`
            : Schema.is(BeanNotFound)(error)
              ? `There's no bean named ${error.bean}`
              : Schema.is(RpcClientError.RpcClientError)(error)
                ? "Can't reach the Beans host. Start it with `beans up`."
                : error.message,
        ),
  ),
  Effect.tapDefect((defect) => Console.error(defect)),
  Effect.provide(NodeServices.layer),
  NodeRuntime.runMain({ disableErrorReporting: true }),
);
