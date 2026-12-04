import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { runMigrations } from "../Migrations.ts";

it.layer(NodeSqliteClient.layer({ filename: ":memory:" }))("131_BotIcon", (it) => {
  it.effect("adds a nullable icon without changing existing bots", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 130 });
      yield* sql`INSERT INTO bots (id, name, slug, created_at, updated_at)
        VALUES ('bot', 'Bot', 'bot', 'now', 'now')`;
      yield* runMigrations({ toMigrationInclusive: 131 });
      assert.deepEqual(yield* sql`SELECT id, name, icon_json FROM bots`, [
        { id: "bot", name: "Bot", icon_json: null },
      ]);
    }),
  );
});
