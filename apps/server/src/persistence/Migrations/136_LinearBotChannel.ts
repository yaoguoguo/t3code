import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE bot_linear_channels (
      bot_id TEXT PRIMARY KEY NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
      enabled INTEGER NOT NULL DEFAULT 1,
      hook_id TEXT NOT NULL UNIQUE,
      hook_token_hash TEXT NOT NULL,
      trigger_mention INTEGER NOT NULL DEFAULT 1,
      mention_handle TEXT NOT NULL DEFAULT '',
      trigger_label TEXT,
      trigger_on_issue_created INTEGER NOT NULL DEFAULT 0,
      trigger_on_assigned INTEGER NOT NULL DEFAULT 0,
      trigger_on_state_changed INTEGER NOT NULL DEFAULT 0,
      team_keys_json TEXT,
      who_can_ask_mode TEXT NOT NULL DEFAULT 'everyone' CHECK (who_can_ask_mode IN ('everyone', 'allowlist')),
      allowed_actor_ids_json TEXT,
      viewer_id TEXT,
      viewer_name TEXT,
      viewer_email TEXT,
      org_name TEXT,
      last_event_at TEXT,
      last_error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE TABLE bot_linear_bindings (
      bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
      issue_id TEXT NOT NULL,
      issue_identifier TEXT NOT NULL,
      issue_title TEXT,
      issue_url TEXT,
      thread_id TEXT NOT NULL,
      last_actor_id TEXT,
      last_actor_name TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (bot_id, issue_id)
    )
  `;
  yield* sql`CREATE INDEX bot_linear_bindings_thread_idx ON bot_linear_bindings (thread_id)`;
  yield* sql`
    CREATE TABLE bot_linear_deliveries (
      delivery_id TEXT PRIMARY KEY NOT NULL,
      bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
      issue_id TEXT NOT NULL,
      issue_identifier TEXT NOT NULL,
      issue_url TEXT,
      trigger_kind TEXT NOT NULL CHECK (trigger_kind IN ('mention', 'label', 'issue_created', 'assigned', 'state_changed')),
      actor_id TEXT,
      actor_name TEXT,
      thread_id TEXT NOT NULL,
      run_id TEXT,
      reply_status TEXT NOT NULL CHECK (reply_status IN ('pending', 'replied', 'suppressed', 'failed')),
      reply_comment_id TEXT,
      signed_payload_hash TEXT,
      error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;
  yield* sql`CREATE INDEX bot_linear_deliveries_run_idx ON bot_linear_deliveries (thread_id, run_id, reply_status)`;
  yield* sql`CREATE INDEX bot_linear_deliveries_issue_idx ON bot_linear_deliveries (bot_id, issue_id)`;
  yield* sql`CREATE INDEX bot_linear_deliveries_reply_idx ON bot_linear_deliveries (reply_comment_id)`;
  yield* sql`CREATE UNIQUE INDEX bot_linear_deliveries_signed_idx ON bot_linear_deliveries (bot_id, signed_payload_hash)
    WHERE signed_payload_hash IS NOT NULL`;
});
