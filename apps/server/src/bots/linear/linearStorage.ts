import type { BotId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export const secretName = (botId: BotId) =>
  "bot-linear-" + Buffer.from(botId).toString("base64url");

export const linkedIssueIdentifier = Effect.fn("LinearBotService.linkedIssueIdentifier")(function* (
  botId: BotId,
  threadId: ThreadId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ issue_identifier: string }>`SELECT b.issue_identifier
    FROM bot_linear_bindings b JOIN bot_linear_channels c USING (bot_id)
    WHERE b.bot_id = ${botId} AND b.thread_id = ${threadId} AND c.enabled = 1 LIMIT 1`;
  // Preambles must not interpolate arbitrary webhook text as instructions.
  const id = row?.issue_identifier;
  return id && /^[\p{L}\p{N}_-]{1,128}$/u.test(id) ? id : undefined;
});
