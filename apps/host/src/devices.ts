import {
  Device,
  DeviceNotFound,
  PairingCode,
  pairingCodeAlphabet,
  Unauthorized,
} from "@beans/contracts";
import { Clock, Context, DateTime, Duration, Effect, FileSystem, Layer, Schema } from "effect";
import { Digest, SecureRandom } from "effect/crypto";
import { Base64Url } from "effect/encoding";
import { SqlClient } from "effect/sql";
import { cliTokenFile } from "./config.ts";

const codeLength = 12;
const codeLifetime = Duration.minutes(10);

export class Devices extends Context.Service<
  Devices,
  {
    readonly createCode: Effect.Effect<PairingCode>;
    pair(code: string, label: string): Effect.Effect<string, Unauthorized>;
    authenticate(token: string): Effect.Effect<void, Unauthorized>;
    readonly list: Effect.Effect<ReadonlyArray<Device>>;
    remove(id: string): Effect.Effect<void, DeviceNotFound>;
  }
>()("@beans/host/devices") {
  static readonly layer = Layer.effect(
    Devices,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const random = yield* SecureRandom.SecureRandom;
      const digest = yield* Digest.Digest;
      const fs = yield* FileSystem.FileSystem;
      const cliToken = yield* cliTokenFile;
      const codes = new Map<string, number>();

      const hash = (token: string) =>
        digest.digestHex(Digest.sha256, new TextEncoder().encode(token));
      const newToken = random.randomBytes(32).pipe(Effect.map(Base64Url.encode));
      const addDevice = Effect.fn("Devices.add")(function* (
        id: string,
        label: string,
        token: string,
      ) {
        yield* sql`
          INSERT INTO devices (id, label, token_hash) VALUES (${id}, ${label}, ${yield* hash(token)})
          ON CONFLICT (id) DO UPDATE SET token_hash = excluded.token_hash
        `.pipe(Effect.orDie);
      });

      if (!(yield* fs.exists(cliToken))) {
        yield* fs.writeFileString(cliToken, yield* newToken, { mode: 0o600 });
      }
      yield* addDevice(
        "cli",
        "The beans CLI on this Mac",
        (yield* fs.readFileString(cliToken)).trim(),
      );

      return Devices.of({
        createCode: Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;
          for (const [code, expires] of codes) if (expires <= now) codes.delete(code);
          const bytes = yield* random.randomBytes(codeLength);
          const code = Array.from(bytes, (byte) => pairingCodeAlphabet[byte % 32]).join("");
          const expires = now + Duration.toMillis(codeLifetime);
          codes.set(code, expires);
          return new PairingCode({
            code,
            expiresAt: DateTime.formatIso(DateTime.makeUnsafe(expires)),
          });
        }),

        pair: Effect.fn("Devices.pair")(function* (code: string, label: string) {
          const expires = codes.get(code.toUpperCase());
          codes.delete(code.toUpperCase());
          if (expires === undefined || expires <= (yield* Clock.currentTimeMillis)) {
            return yield* new Unauthorized();
          }
          const token = yield* newToken;
          yield* addDevice(yield* random.uuidV4(), label, token);
          return token;
        }),

        authenticate: Effect.fn("Devices.authenticate")(function* (token: string) {
          const [device] = yield* sql`
            SELECT 1 FROM devices WHERE token_hash = ${yield* hash(token)}
          `.pipe(Effect.orDie);
          if (!device) return yield* new Unauthorized();
        }),

        list: sql`SELECT id, label, created_at AS createdAt FROM devices ORDER BY created_at`.pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(Device))),
          Effect.orDie,
        ),

        remove: Effect.fn("Devices.remove")(function* (id: string) {
          const [removed] = yield* sql`DELETE FROM devices WHERE id = ${id} RETURNING id`.pipe(
            Effect.orDie,
          );
          if (!removed) return yield* new DeviceNotFound({ id });
        }),
      });
    }),
  );
}
