// @effect-diagnostics nodeBuiltinImport:off
import * as NodeHttp from "node:http";
import { NodeHttpServer, NodeServices } from "@effect/platform-node";
import {
  Authentication,
  BeansRpcs,
  PairRequest,
  PairResponse,
  Unauthorized,
} from "@beans/contracts";
import { Config, Effect, Layer, Option } from "effect";
import { Digest, SecureRandom } from "effect/crypto";
import { Headers, HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { RpcSerialization, RpcServer } from "effect/rpc";
import { Beans } from "./beans.ts";
import { Chats } from "./chats.ts";
import { hostPort } from "./config.ts";
import { Containers } from "./containers.ts";
import { Database } from "./db.ts";
import { Devices } from "./devices.ts";
import { Lifecycle } from "./lifecycle.ts";
import { Routines } from "./routines.ts";

const Handlers = BeansRpcs.toLayer(
  Effect.gen(function* () {
    const beans = yield* Beans;
    const devices = yield* Devices;
    const chats = yield* Chats;
    const routines = yield* Routines;
    const lifecycle = yield* Lifecycle;
    return {
      CreateBean: (input) => beans.create(input),
      UpdateBean: (input) => beans.update(input),
      ListBeans: () => beans.list,
      OpenChat: ({ bean }) => beans.open(bean),
      SendMessage: ({ bean, text, queue }) => chats.send(bean, text, queue ?? false),
      GetUsage: ({ bean }) => beans.usage(bean),
      CreatePairingCode: () => devices.createCode,
      ListDevices: () => devices.list,
      RemoveDevice: ({ id }) => devices.remove(id),
      CreateRoutine: ({ bean, schedule, prompt }) => routines.create(bean, schedule, prompt),
      ListRoutines: ({ bean }) => routines.list(bean),
      DeleteRoutine: ({ id }) => routines.remove(id),
      DeleteBean: ({ bean }) => lifecycle.remove(bean),
      CreateBackup: () => lifecycle.backup,
    };
  }),
);

const Authenticate = Layer.effect(
  Authentication,
  Effect.gen(function* () {
    const devices = yield* Devices;
    return (effect, { headers }) =>
      Option.match(Headers.get(headers, "authorization"), {
        onNone: () => new Unauthorized(),
        onSome: (value) => devices.authenticate(value.replace(/^Bearer /, "")),
      }).pipe(Effect.andThen(effect));
  }),
);

const Pair = HttpRouter.add(
  "POST",
  "/pair",
  Effect.gen(function* () {
    const devices = yield* Devices;
    const { code, label } = yield* HttpServerRequest.schemaBodyJson(PairRequest);
    const token = yield* devices.pair(code, label);
    return yield* HttpServerResponse.schemaJson(PairResponse)({ token });
  }).pipe(
    Effect.catchTags({
      Unauthorized: () => Effect.succeed(HttpServerResponse.empty({ status: 401 })),
      SchemaError: () => Effect.succeed(HttpServerResponse.empty({ status: 400 })),
    }),
  ),
);

export const Host = HttpRouter.serve(
  Layer.mergeAll(RpcServer.layerHttp({ group: BeansRpcs, path: "/rpc" }), Pair),
).pipe(
  Layer.provide([Handlers, Authenticate, RpcSerialization.layerJson]),
  Layer.provide([Routines.layer, Lifecycle.layer]),
  Layer.provide(Chats.layer),
  Layer.provide([Beans.layer, Devices.layer]),
  Layer.provide([Containers.layer, Database]),
  Layer.provide(
    NodeHttpServer.layerConfig(NodeHttp.createServer, {
      port: hostPort,
      host: Config.succeed("127.0.0.1"),
    }),
  ),
  Layer.provide([NodeServices.layer, SecureRandom.layerWebCrypto, Digest.layerWebCrypto]),
);
