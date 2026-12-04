import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { runMigrations } from "../Migrations.ts";

it.layer(NodeSqliteClient.layer({ filename: ":memory:" }))("130_FeishuBotChannel", (it) => {
  it.effect("preserves existing bots and enforces message deduplication per bot", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 129 });
      yield* sql`INSERT INTO bots (id, name, slug, created_at, updated_at)
        VALUES ('bot', 'Bot', 'bot', 'now', 'now')`;
      yield* runMigrations({ toMigrationInclusive: 130 });
      yield* sql`INSERT INTO bot_feishu_channels
        (bot_id, app_id, hook_id, hook_token_hash, created_at, updated_at)
        VALUES ('bot', 'app', 'hook', 'hash', 'now', 'now')`;
      assert.deepEqual(yield* sql`SELECT domain, dm_thread_mode FROM bot_feishu_channels`, [
        { domain: "feishu", dm_thread_mode: "primary" },
      ]);
      for (const event of ["first", "retry"]) {
        yield* sql`INSERT OR IGNORE INTO bot_feishu_deliveries
          (event_id, bot_id, external_chat_id, external_message_id, thread_id, reply_status, created_at, updated_at)
          VALUES (${event}, 'bot', 'chat', 'message', 'thread', 'pending', 'now', 'now')`;
      }
      assert.deepEqual(yield* sql`SELECT event_id FROM bot_feishu_deliveries`, [
        { event_id: "first" },
      ]);
    }),
  );
});
