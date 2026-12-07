import { SqliteClient, SqliteMigrator } from "@effect/sql-sqlite-node";
import { Effect, FileSystem, Layer } from "effect";
import { SqlClient } from "effect/sql";
import { beansHome } from "./config.ts";

const migrations = SqliteMigrator.fromRecord({
  "0001_init": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const now = sql.literal("(strftime('%Y-%m-%dT%H:%M:%fZ'))");
    yield* sql`CREATE TABLE beans (
      name TEXT PRIMARY KEY,
      created_at TEXT NOT NULL DEFAULT ${now}
    )`;
    yield* sql`CREATE TABLE chats (
      id TEXT PRIMARY KEY,
      bean TEXT NOT NULL REFERENCES beans (name),
      session_id TEXT,
      created_at TEXT NOT NULL DEFAULT ${now}
    )`;
    yield* sql`CREATE TABLE messages (
      id INTEGER PRIMARY KEY,
      chat_id TEXT NOT NULL REFERENCES chats (id),
      role TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT ${now}
    )`;
    yield* sql`CREATE TABLE turn_events (
      id INTEGER PRIMARY KEY,
      message_id INTEGER NOT NULL REFERENCES messages (id),
      type TEXT NOT NULL,
      payload TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT ${now}
    )`;
  }),
  "0002_bean_settings": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`ALTER TABLE beans ADD COLUMN shape TEXT NOT NULL DEFAULT 'bean'`;
    yield* sql`ALTER TABLE beans ADD COLUMN color TEXT NOT NULL DEFAULT 'cyan'`;
    yield* sql`ALTER TABLE beans ADD COLUMN instructions TEXT NOT NULL DEFAULT ''`;
    yield* sql`ALTER TABLE beans ADD COLUMN provider TEXT NOT NULL DEFAULT 'claude'`;
    yield* sql`ALTER TABLE beans ADD COLUMN model TEXT NOT NULL DEFAULT 'default'`;
    yield* sql`ALTER TABLE beans ADD COLUMN effort TEXT NOT NULL DEFAULT 'default'`;
  }),
  "0003_devices": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE devices (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ'))
    )`;
  }),
  "0004_turns": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`ALTER TABLE beans ADD COLUMN id TEXT`;
    yield* sql`UPDATE beans SET id = lower(hex(randomblob(16)))`;
    yield* sql`CREATE UNIQUE INDEX beans_id ON beans (id)`;
    yield* sql`ALTER TABLE chats ADD COLUMN context_tokens INTEGER NOT NULL DEFAULT 0`;
    yield* sql`ALTER TABLE chats ADD COLUMN last_turn_at TEXT`;
  }),
  "0005_routines": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE routines (
      id TEXT PRIMARY KEY,
      chat_id TEXT NOT NULL REFERENCES chats (id),
      schedule TEXT NOT NULL,
      prompt TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ'))
    )`;
  }),
  "0006_usage": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`ALTER TABLE beans ADD COLUMN cap REAL NOT NULL DEFAULT 100`;
    yield* sql`CREATE TABLE turns (
      id INTEGER PRIMARY KEY,
      chat_id TEXT NOT NULL REFERENCES chats (id),
      provider TEXT NOT NULL,
      started_at TEXT NOT NULL,
      ended_at TEXT NOT NULL,
      used_before REAL NOT NULL,
      used_after REAL NOT NULL,
      resets_at TEXT NOT NULL,
      cost REAL NOT NULL
    )`;
  }),
});

export const Database = Layer.unwrap(
  Effect.gen(function* () {
    const home = yield* beansHome;
    yield* (yield* FileSystem.FileSystem).makeDirectory(home, { recursive: true });
    return SqliteMigrator.layer({ loader: migrations }).pipe(
      Layer.provideMerge(SqliteClient.layer({ filename: `${home}/beans.db` })),
    );
  }),
);
