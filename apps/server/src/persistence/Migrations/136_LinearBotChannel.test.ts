import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { runMigrations } from "../Migrations.ts";

it.layer(NodeSqliteClient.layer({ filename: ":memory:" }))("136_LinearBotChannel", (it) => {
  it.effect("adds Linear defaults without changing existing Bots and cascades Bot deletion", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 135 });
      yield* sql`PRAGMA foreign_keys = ON`;
      yield* sql`INSERT INTO bots (id, name, slug, created_at, updated_at)
        VALUES ('bot', 'Bot', 'bot', 'now', 'now')`;
      yield* runMigrations({ toMigrationInclusive: 136 });
      yield* sql`INSERT INTO bot_linear_channels
        (bot_id, hook_id, hook_token_hash, created_at, updated_at)
        VALUES ('bot', 'bot-linear:bot', 'hash', 'now', 'now')`;
      assert.deepEqual(
        yield* sql`SELECT enabled, trigger_mention, who_can_ask_mode FROM bot_linear_channels`,
        [{ enabled: 1, trigger_mention: 1, who_can_ask_mode: "everyone" }],
      );
      yield* sql`INSERT INTO bot_linear_bindings
        (bot_id, issue_id, issue_identifier, thread_id, created_at, updated_at)
        VALUES ('bot', 'issue', 'ENG-1', 'thread', 'now', 'now')`;
      yield* sql`INSERT INTO bot_linear_deliveries
        (delivery_id, bot_id, issue_id, issue_identifier, trigger_kind, thread_id, reply_status, created_at, updated_at)
        VALUES ('one', 'bot', 'issue', 'ENG-1', 'mention', 'thread', 'pending', 'now', 'now')`;
      yield* sql`DELETE FROM bots WHERE id = 'bot'`;
      assert.lengthOf(yield* sql`SELECT * FROM bot_linear_channels`, 0);
      assert.lengthOf(yield* sql`SELECT * FROM bot_linear_bindings`, 0);
      assert.lengthOf(yield* sql`SELECT * FROM bot_linear_deliveries`, 0);
    }),
  );
});
