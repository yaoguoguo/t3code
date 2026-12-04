import { useNavigate } from "@tanstack/react-router";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { BotId, EnvironmentId, ProjectId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";

import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { toastManager } from "../ui/toast";

export function useOpenBotChat(mode: "primary" | "new" = "primary") {
  const navigate = useNavigate();
  const gt = useGT();
  const messages = useMessages();
  const run = useAtomCommand(
    mode === "primary"
      ? serverEnvironment.botsOpenPrimaryThread
      : serverEnvironment.botsCreateThread,
    { reportFailure: false },
  );
  return async (environmentId: EnvironmentId, botId: BotId, projectId?: ProjectId) => {
    const result = await run({
      environmentId,
      input: { botId, ...(mode === "new" && projectId !== undefined ? { projectId } : {}) },
    });
    if (result._tag === "Success") {
      await navigate({
        to: "/$environmentId/$threadId",
        params: { environmentId, threadId: result.value.threadId },
      });
      return true;
    } else if (!isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: gt`Could not open bot chat`,
        description: error instanceof Error ? errorDisplayMessage(error, messages) : undefined,
      });
    }
    return false;
  };
}
