import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE bots ADD COLUMN first_run_completed_at TEXT`;
  yield* sql`UPDATE bots SET first_run_completed_at = updated_at WHERE primary_thread_id IS NOT NULL`;
});
