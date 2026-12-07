import { NodeSocket } from "@effect/platform-node";
import { Authentication, BeanFailed, BeansRpcs, Operation } from "@beans/contracts";
import { Console, Context, Effect, FileSystem, Layer, Option, Schema, SchemaAST } from "effect";
import { McpProtocol, McpServer, Tool, Toolkit } from "effect/ai";
import { Argument, Command, Flag } from "effect/cli";
import { Headers } from "effect/http";
import { type Rpc, RpcClient, RpcClientError, RpcMiddleware, RpcSerialization } from "effect/rpc";
import { cliTokenFile, hostPort } from "./config.ts";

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

const Authenticated = RpcMiddleware.layerClient(
  Authentication,
  Effect.gen(function* () {
    const file = yield* cliTokenFile;
    const token = (yield* (yield* FileSystem.FileSystem)
      .readFileString(file)
      .pipe(
        Effect.mapError(
          () =>
            new BeanFailed({ message: `${file} is missing. Start the host with \`beans up\`.` }),
        ),
      )).trim();
    return ({ request, next }) =>
      next({
        ...request,
        headers: Headers.set(request.headers, "authorization", `Bearer ${token}`),
      });
  }),
);

const client = RpcClient.make(BeansRpcs);

export const withHost = <A, E>(use: (host: Effect.Success<typeof client>) => Effect.Effect<A, E>) =>
  client.pipe(Effect.flatMap(use), Effect.scoped, Effect.provide([Protocol, Authenticated]));

type Payload = Readonly<Record<string, unknown>>;
type Codec = Schema.Codec<unknown, unknown>;

export const operations = Array.from(
  BeansRpcs.requests,
  ([tag, rpc]: [
    string,
    Pick<Rpc.AnyWithProps, "payloadSchema" | "successSchema" | "errorSchema" | "annotations">,
  ]) => ({
    tag,
    fields: ("fields" in rpc.payloadSchema ? rpc.payloadSchema.fields : {}) as Record<
      string,
      Codec
    >,
    success: rpc.successSchema as Codec,
    failure: rpc.errorSchema as Codec,
    ...Context.getUnsafe(rpc.annotations, Operation),
  }),
);

type Op = (typeof operations)[number];

const call = (op: Op, payload: Payload) =>
  withHost((host) =>
    (host as unknown as Record<string, (payload: Payload) => Effect.Effect<unknown, Error>>)[
      op.tag
    ]!(payload),
  );

const parameter = (name: string, schema: Codec) => {
  const number = SchemaAST.isNumber(schema.ast);
  if (!schema.ast.context?.isOptional) {
    return (number ? Argument.Finite(name) : Argument.String(name)).pipe(
      Argument.withSchema(schema),
    );
  }
  if (SchemaAST.isBoolean(schema.ast)) return Flag.Boolean(name).pipe(Flag.withDefault(false));
  return (number ? Flag.Finite(name) : Flag.String(name)).pipe(
    Flag.withSchema(schema),
    Flag.optional,
  );
};

const print = (op: Op, value: unknown) =>
  value === undefined
    ? Effect.void
    : typeof value === "string"
      ? Console.log(value)
      : Schema.encodeEffect(Schema.fromJsonString(op.success, { space: 2 }))(value).pipe(
          Effect.flatMap(Console.log),
        );

const command = (op: Op) =>
  Command.make(
    op.cli.split(" ").at(-1)!,
    Object.fromEntries(
      Object.entries(op.fields).map(([name, schema]) => [name, parameter(name, schema)]),
    ),
    (input: Record<string, unknown>) =>
      call(
        op,
        Object.fromEntries(
          Object.entries(input).flatMap(([name, value]) =>
            Option.isOption(value)
              ? Option.match(value, { onNone: () => [], onSome: (some) => [[name, some]] })
              : [[name, value]],
          ),
        ),
      ).pipe(Effect.flatMap((value) => print(op, value))),
  ).pipe(Command.withDescription(op.description));

export const operationCommands = Object.entries(
  Object.groupBy(operations, (op) => (op.cli.includes(" ") ? op.cli.split(" ")[0]! : "")),
).flatMap(([group, ops]) =>
  group === ""
    ? ops!.map(command)
    : [Command.make(group).pipe(Command.withSubcommands(ops!.map(command)))],
);

export const explain = (error: Error) =>
  Schema.is(RpcClientError.RpcClientError)(error)
    ? "Can't reach the Beans host. Start it with `beans up`."
    : error.message;

export const toolkit = Toolkit.make(
  ...operations.map((op) =>
    Tool.make(op.tag, {
      description: op.description,
      parameters: Object.keys(op.fields).length > 0 ? Schema.Struct(op.fields) : Tool.EmptyParams,
      success: op.success,
      failure: Schema.Union([op.failure, BeanFailed]),
    }),
  ),
);

export const McpStdio = McpServer.layerStdio({
  name: "beans",
  version: "0.0.0",
  protocols: [McpProtocol.v2025_06_18, McpProtocol.v2026_07_28],
  onStdinEnd: "interrupt",
  registrations: McpServer.toolkit(toolkit).pipe(
    Layer.provide(
      toolkit.toLayer(
        Object.fromEntries(
          operations.map((op) => [
            op.tag,
            (payload: Payload) =>
              call(op, payload).pipe(
                Effect.mapError((error) =>
                  Schema.is(op.failure)(error)
                    ? error
                    : new BeanFailed({ message: explain(error) }),
                ),
              ),
          ]),
        ) as never,
      ),
    ),
  ),
});
