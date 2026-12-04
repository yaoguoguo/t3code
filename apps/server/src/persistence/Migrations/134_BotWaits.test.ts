import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { runMigrations } from "../Migrations.ts";

it.layer(NodeSqliteClient.layer({ filename: ":memory:" }))("134_BotWaits", (it) => {
  it.effect("keeps waits when an item is deleted and removes them when their Bot is deleted", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`PRAGMA foreign_keys = ON`;
      yield* runMigrations({ toMigrationInclusive: 134 });
      yield* sql`INSERT INTO bots (id, name, slug, created_at, updated_at)
        VALUES ('bot', 'Bot', 'bot', '2026-01-01', '2026-01-01')`;
      yield* sql`INSERT INTO bot_items (id, bot_id, number, title, status, last_activity_at, created_at, updated_at)
        VALUES ('item', 'bot', 1, 'Build', 'waiting', '2026-01-01', '2026-01-01', '2026-01-01')`;
      yield* sql`INSERT INTO bot_waits
        (id, bot_id, thread_id, item_id, kind, label, prompt, wake_at, status, created_at, updated_at)
        VALUES ('wait', 'bot', 'thread', 'item', 'timer', 'Timer', 'Resume', '2026-01-02',
          'waiting', '2026-01-01', '2026-01-01')`;
      yield* sql`DELETE FROM bot_items WHERE id = 'item'`;
      assert.deepEqual(yield* sql`SELECT item_id FROM bot_waits`, [{ item_id: null }]);
      yield* sql`DELETE FROM bots WHERE id = 'bot'`;
      assert.deepEqual(yield* sql`SELECT id FROM bot_waits`, []);
    }),
  );
});
