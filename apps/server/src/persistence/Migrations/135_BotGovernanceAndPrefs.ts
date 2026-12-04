import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE bots ADD COLUMN enabled INTEGER NOT NULL DEFAULT 1`;
  yield* sql`ALTER TABLE bots ADD COLUMN auto_tidy_mode TEXT NOT NULL DEFAULT 'idle'`;
  yield* sql`ALTER TABLE bots ADD COLUMN auto_tidy_time_of_day TEXT NOT NULL DEFAULT '23:00'`;
  yield* sql`ALTER TABLE bots ADD COLUMN notifications_json TEXT`;
  yield* sql`ALTER TABLE bot_feishu_channels ADD COLUMN who_can_ask_mode TEXT NOT NULL DEFAULT 'everyone'`;
  yield* sql`ALTER TABLE bot_feishu_channels ADD COLUMN allowed_sender_open_ids_json TEXT`;
});
