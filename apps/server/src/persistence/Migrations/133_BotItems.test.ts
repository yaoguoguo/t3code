import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { runMigrations } from "../Migrations.ts";

it.layer(NodeSqliteClient.layer({ filename: ":memory:" }))("133_BotItems", (it) => {
  it.effect("defaults existing Bots to five days and preserves their data", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 132 });
      yield* sql`INSERT INTO bots (id, name, slug, created_at, updated_at)
        VALUES ('bot', 'Existing', 'existing', '2026-12-01', '2026-12-01')`;
      yield* runMigrations({ toMigrationInclusive: 133 });
      assert.deepEqual(yield* sql`SELECT id, name, items_stale_days FROM bots`, [
        { id: "bot", name: "Existing", items_stale_days: 5 },
      ]);
    }),
  );
});
