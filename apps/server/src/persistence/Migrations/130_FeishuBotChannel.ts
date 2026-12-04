import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE bot_feishu_channels (
      bot_id TEXT PRIMARY KEY NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
      enabled INTEGER NOT NULL DEFAULT 1,
      domain TEXT NOT NULL DEFAULT 'feishu' CHECK (domain IN ('feishu', 'lark')),
      app_id TEXT NOT NULL,
      hook_id TEXT NOT NULL UNIQUE,
      hook_token_hash TEXT NOT NULL,
      require_mention_in_group INTEGER NOT NULL DEFAULT 1,
      dm_thread_mode TEXT NOT NULL DEFAULT 'primary' CHECK (dm_thread_mode IN ('primary', 'per_chat')),
      bot_open_id TEXT,
      bot_app_name TEXT,
      last_event_at TEXT,
      last_error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE TABLE bot_feishu_bindings (
      bot_id TEXT NOT NULL REFERENCES bot_feishu_channels(bot_id) ON DELETE CASCADE,
      external_chat_id TEXT NOT NULL,
      external_root_id TEXT NOT NULL DEFAULT '',
      chat_type TEXT NOT NULL CHECK (chat_type IN ('p2p', 'group')),
      thread_id TEXT NOT NULL,
      last_external_message_id TEXT,
      last_sender_open_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (bot_id, external_chat_id, external_root_id)
    )
  `;
  yield* sql`CREATE INDEX bot_feishu_bindings_thread_idx ON bot_feishu_bindings (thread_id)`;
  yield* sql`
    CREATE TABLE bot_feishu_deliveries (
      event_id TEXT PRIMARY KEY NOT NULL,
      bot_id TEXT NOT NULL REFERENCES bot_feishu_channels(bot_id) ON DELETE CASCADE,
      external_chat_id TEXT NOT NULL,
      external_root_id TEXT NOT NULL DEFAULT '',
      external_message_id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      run_id TEXT,
      reply_status TEXT NOT NULL CHECK (reply_status IN ('pending', 'replied', 'suppressed', 'failed')),
      reply_message_id TEXT,
      error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;
  yield* sql`CREATE INDEX bot_feishu_deliveries_run_idx ON bot_feishu_deliveries (thread_id, run_id, reply_status)`;
  yield* sql`CREATE UNIQUE INDEX bot_feishu_deliveries_message_idx ON bot_feishu_deliveries (bot_id, external_message_id)`;
});
