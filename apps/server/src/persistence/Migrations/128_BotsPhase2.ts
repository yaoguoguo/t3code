import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE bots ADD COLUMN last_memory_tidied_at TEXT`;
  yield* sql`ALTER TABLE scheduled_tasks ADD COLUMN bot_id TEXT`;
  yield* sql`ALTER TABLE scheduled_tasks ADD COLUMN read_only INTEGER NOT NULL DEFAULT 0`;
  yield* sql`CREATE INDEX scheduled_tasks_bot_idx ON scheduled_tasks (bot_id) WHERE bot_id IS NOT NULL`;
});
