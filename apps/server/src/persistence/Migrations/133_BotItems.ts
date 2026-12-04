import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE bots ADD COLUMN items_stale_days INTEGER NOT NULL DEFAULT 5`;
  yield* sql`CREATE TABLE bot_items (
    id TEXT PRIMARY KEY NOT NULL,
    bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
    number INTEGER NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL CHECK (status IN ('needs_you', 'in_progress', 'waiting', 'done')),
    source_thread_id TEXT,
    snoozed_until TEXT,
    closed_at TEXT,
    last_activity_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (bot_id, number)
  )`;
  yield* sql`CREATE TABLE bot_item_events (
    id TEXT PRIMARY KEY NOT NULL,
    item_id TEXT NOT NULL REFERENCES bot_items(id) ON DELETE CASCADE,
    bot_id TEXT NOT NULL,
    actor TEXT NOT NULL CHECK (actor IN ('owner', 'bot', 'system')),
    kind TEXT NOT NULL CHECK (kind IN (
      'created', 'comment', 'status_changed', 'snoozed', 'closed', 'reopened', 'linked', 'wait_ended'
    )),
    body TEXT NOT NULL DEFAULT '',
    metadata_json TEXT,
    created_at TEXT NOT NULL
  )`;
  yield* sql`CREATE TABLE bot_item_links (
    id TEXT PRIMARY KEY NOT NULL,
    item_id TEXT NOT NULL REFERENCES bot_items(id) ON DELETE CASCADE,
    bot_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('thread', 'worker', 'pull_request', 'wait', 'url')),
    ref TEXT NOT NULL,
    label TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (item_id, kind, ref)
  )`;
  yield* sql`CREATE INDEX idx_bot_items_activity ON bot_items (bot_id, status, last_activity_at DESC)`;
  yield* sql`CREATE INDEX idx_bot_item_events_timeline ON bot_item_events (item_id, created_at ASC)`;
  yield* sql`CREATE INDEX idx_bot_item_links_ref ON bot_item_links (bot_id, kind, ref)`;
});
