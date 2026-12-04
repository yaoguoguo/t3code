import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE bots (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      default_project_id TEXT,
      model_selection_json TEXT,
      runtime_mode TEXT,
      interaction_mode TEXT,
      tool_overrides_json TEXT,
      primary_thread_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      archived_at TEXT
    )
  `;
  yield* sql`CREATE INDEX bots_archived_updated_idx ON bots (archived_at, updated_at DESC)`;
  yield* sql`
    CREATE INDEX orchestration_v2_projection_threads_bot_idx
    ON orchestration_v2_projection_threads (json_extract(payload_json, '$.botId'))
    WHERE json_extract(payload_json, '$.botId') IS NOT NULL
  `;
});
