import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE bots ADD COLUMN auto_tidy_memory_enabled INTEGER NOT NULL DEFAULT 0`;
  yield* sql`ALTER TABLE bots ADD COLUMN auto_tidy_idle_minutes INTEGER NOT NULL DEFAULT 60`;
});
