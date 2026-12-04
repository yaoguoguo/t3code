import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { runMigrations } from "../Migrations.ts";

it.layer(NodeSqliteClient.layer({ filename: ":memory:" }))("135_BotGovernanceAndPrefs", (it) => {
  it.effect("preserves existing Bots and channels with permissive defaults", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 134 });
      yield* sql`INSERT INTO bots (id, name, slug, created_at, updated_at)
        VALUES ('bot', 'Bot', 'bot', '2026-01-01', '2026-01-01')`;
      yield* sql`INSERT INTO bot_feishu_channels (bot_id, app_id, hook_id, hook_token_hash, created_at, updated_at)
        VALUES ('bot', 'app', 'hook', 'hash', '2026-01-01', '2026-01-01')`;
      yield* runMigrations({ toMigrationInclusive: 135 });
      assert.deepEqual(
        yield* sql`SELECT enabled, auto_tidy_mode, auto_tidy_time_of_day, notifications_json FROM bots`,
        [
          {
            enabled: 1,
            auto_tidy_mode: "idle",
            auto_tidy_time_of_day: "23:00",
            notifications_json: null,
          },
        ],
      );
      assert.deepEqual(
        yield* sql`SELECT who_can_ask_mode, allowed_sender_open_ids_json FROM bot_feishu_channels`,
        [{ who_can_ask_mode: "everyone", allowed_sender_open_ids_json: null }],
      );
    }),
  );
});
