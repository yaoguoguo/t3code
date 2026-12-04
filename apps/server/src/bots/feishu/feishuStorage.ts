import type { BotId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { hashToken } from "./feishuCrypto.ts";

export const secretName = (botId: BotId) => `bot-feishu-${hashToken(botId)}`;

export const hasThreadBinding = Effect.fn("FeishuBotService.hasThreadBinding")(function* (
  threadId: ThreadId,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    SELECT 1 FROM bot_feishu_bindings AS binding
    JOIN bot_feishu_channels AS channel USING (bot_id)
    WHERE binding.thread_id = ${threadId} AND channel.enabled = 1 LIMIT 1
  `;
  return rows.length > 0;
});
