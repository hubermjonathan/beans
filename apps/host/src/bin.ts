#!/usr/bin/env node
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { BeanFailed } from "@beans/contracts";
import { Console, Effect, Layer, Schema } from "effect";
import { Argument, CliError, Command } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { RpcClientError } from "effect/rpc";
import { dockerEnv } from "./config.ts";
import { Host } from "./host.ts";
import { McpStdio, operationCommands, withHost } from "./operations.ts";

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

const up = Command.make("up", {}, () => Layer.launch(Host)).pipe(
  Command.withDescription("Run the host on localhost"),
);

const mcp = Command.make("mcp", {}, () => Layer.launch(McpStdio)).pipe(
  Command.withDescription("Serve every operation as an MCP tool over stdio"),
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
).pipe(Command.withDescription("Sign a bean's chat in to Claude"));

const shell = Command.make("shell", { bean }, ({ bean }) =>
  withHost((host) => host.OpenChat({ bean })).pipe(
    Effect.andThen(({ container }) =>
      docker(["exec", "--interactive", "--tty", container, "bash"], true),
    ),
  ),
).pipe(Command.withDescription("Open a shell in a bean's chat container"));

Command.make("beans").pipe(
  Command.withSubcommands([up, mcp, signIn, shell, ...operationCommands]),
  Command.run({ version: "0.0.0" }),
  Effect.tapError((error) =>
    CliError.isCliError(error)
      ? Effect.void
      : Console.error(
          Schema.is(RpcClientError.RpcClientError)(error)
            ? "Can't reach the Beans host. Start it with `beans up`."
            : error.message,
        ),
  ),
  Effect.tapDefect((defect) => Console.error(defect)),
  Effect.provide(NodeServices.layer),
  NodeRuntime.runMain({ disableErrorReporting: true }),
);
