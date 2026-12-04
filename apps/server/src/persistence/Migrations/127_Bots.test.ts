import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";

it.layer(NodeSqliteClient.layer({ filename: ":memory:" }))("127_Bots", (it) => {
  it.effect("adds the Bot metadata table and index to an existing database", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 126 });
      assert.deepEqual(yield* runMigrations({ toMigrationInclusive: 127 }), [[127, "Bots"]]);
      yield* sql`
        INSERT INTO bots (id, name, slug, created_at, updated_at)
        VALUES ('bot-1', 'Assistant', 'assistant', 'now', 'now')
      `;
      assert.deepEqual(yield* sql`SELECT primary_thread_id, archived_at FROM bots`, [
        { primary_thread_id: null, archived_at: null },
      ]);
      assert.lengthOf(
        yield* sql`SELECT name FROM sqlite_master WHERE name = 'bots_archived_updated_idx'`,
        1,
      );
    }),
  );
});
