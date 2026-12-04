import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE bot_waits (
    id TEXT PRIMARY KEY NOT NULL,
    bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
    thread_id TEXT NOT NULL,
    item_id TEXT REFERENCES bot_items(id) ON DELETE SET NULL,
    kind TEXT NOT NULL CHECK (kind IN ('timer', 'pull_request')),
    label TEXT NOT NULL,
    prompt TEXT NOT NULL,
    pr_url TEXT,
    pr_owner TEXT,
    pr_repo TEXT,
    pr_number INTEGER,
    pr_baseline_json TEXT,
    wake_at TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('waiting', 'fired', 'expired', 'cancelled')),
    outcome_summary TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    ended_at TEXT
  )`;
  yield* sql`CREATE INDEX idx_bot_waits_due ON bot_waits (status, wake_at)`;
  yield* sql`CREATE INDEX idx_bot_waits_bot ON bot_waits (bot_id, status, created_at DESC)`;
});
