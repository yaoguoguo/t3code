import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { runMigrations } from "../Migrations.ts";

it.layer(NodeSqliteClient.layer({ filename: ":memory:" }))("132_BotHomeAndFirstRun", (it) => {
  it.effect("only backfills first-run completion for Bots with established primary chats", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const timestamp = "2026-12-01T00:00:00.000Z";
      yield* runMigrations({ toMigrationInclusive: 131 });
      yield* sql`INSERT INTO bots (id, name, slug, primary_thread_id, created_at, updated_at)
        VALUES ('existing', 'Existing', 'existing', 'primary', ${timestamp}, ${timestamp}),
               ('new', 'New', 'new', NULL, ${timestamp}, ${timestamp})`;
      yield* runMigrations({ toMigrationInclusive: 132 });
      assert.deepEqual(yield* sql`SELECT id, first_run_completed_at FROM bots ORDER BY id`, [
        { id: "existing", first_run_completed_at: timestamp },
        { id: "new", first_run_completed_at: null },
      ]);
    }),
  );
});
