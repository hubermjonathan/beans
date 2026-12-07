// @effect-diagnostics nodeBuiltinImport:off
import * as NodeHttp from "node:http";
import { NodeHttpServer, NodeServices } from "@effect/platform-node";
import { BeansRpcs } from "@beans/contracts";
import { Config, Effect, Layer } from "effect";
import { SecureRandom } from "effect/crypto";
import { HttpRouter } from "effect/http";
import { RpcSerialization, RpcServer } from "effect/rpc";
import { Beans } from "./beans.ts";
import { hostPort } from "./config.ts";
import { Containers } from "./containers.ts";
import { Database } from "./db.ts";

const Handlers = BeansRpcs.toLayer(
  Effect.gen(function* () {
    const beans = yield* Beans;
    return {
      CreateBean: (input) => beans.create(input),
      UpdateBean: (input) => beans.update(input),
      ListBeans: () => beans.list,
      OpenChat: ({ bean }) => beans.open(bean),
      SendMessage: ({ bean, text }) => beans.send(bean, text),
      GetUsage: ({ bean }) => beans.usage(bean),
    };
  }),
);

export const Host = HttpRouter.serve(RpcServer.layerHttp({ group: BeansRpcs, path: "/rpc" })).pipe(
  Layer.provide([Handlers, RpcSerialization.layerJson]),
  Layer.provide(Beans.layer),
  Layer.provide([Containers.layer, Database]),
  Layer.provide(
    NodeHttpServer.layerConfig(NodeHttp.createServer, {
      port: hostPort,
      host: Config.succeed("127.0.0.1"),
    }),
  ),
  Layer.provide([NodeServices.layer, SecureRandom.layerWebCrypto]),
);
