import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";

it.layer(NodeSqliteClient.layer({ filename: ":memory:" }))("128_BotsPhase2", (it) => {
  it.effect("adds nullable Bot metadata and defaults schedules to writable", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 127 });
      yield* sql`INSERT INTO bots (id, name, slug, created_at, updated_at)
        VALUES ('bot', 'Bot', 'bot', 'now', 'now')`;
      assert.deepEqual(yield* runMigrations({ toMigrationInclusive: 128 }), [[128, "BotsPhase2"]]);
      assert.deepEqual(yield* sql`SELECT last_memory_tidied_at FROM bots`, [
        { last_memory_tidied_at: null },
      ]);
      const columns = yield* sql<{ name: string; dflt_value: string | null }>`
        SELECT name, dflt_value FROM pragma_table_info('scheduled_tasks')
        WHERE name IN ('bot_id', 'read_only') ORDER BY name`;
      assert.deepEqual(columns, [
        { name: "bot_id", dflt_value: null },
        { name: "read_only", dflt_value: "0" },
      ]);
      assert.lengthOf(
        yield* sql`
        SELECT name FROM sqlite_master WHERE name = 'scheduled_tasks_bot_idx'
      `,
        1,
      );
    }),
  );
});
