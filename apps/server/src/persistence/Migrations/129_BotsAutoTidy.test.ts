import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";

it.layer(NodeSqliteClient.layer({ filename: ":memory:" }))("129_BotsAutoTidy", (it) => {
  it.effect("keeps existing Bots opted out and defaults the idle threshold to one hour", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 128 });
      yield* sql`INSERT INTO bots (id, name, slug, created_at, updated_at)
        VALUES ('bot', 'Bot', 'bot', 'now', 'now')`;
      yield* runMigrations({ toMigrationInclusive: 129 });
      assert.deepEqual(
        yield* sql`SELECT auto_tidy_memory_enabled, auto_tidy_idle_minutes FROM bots`,
        [{ auto_tidy_memory_enabled: 0, auto_tidy_idle_minutes: 60 }],
      );
    }),
  );
});
