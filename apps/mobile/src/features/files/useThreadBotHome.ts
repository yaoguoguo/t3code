import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";

export function useThreadBotHome(
  thread: Pick<EnvironmentThreadShell, "botId" | "environmentId"> | null,
  worktreePath: string | null,
) {
  const botId = thread?.botId;
  const bots = useEnvironmentQuery(
    thread !== null && botId != null && worktreePath === null
      ? serverEnvironment.botsLive({ environmentId: thread.environmentId, input: {} })
      : null,
  );
  const bot = bots.data?.bots.find((entry) => entry.id === botId);
  return bot?.homePath ? { cwd: bot.homePath, name: bot.name } : null;
}
