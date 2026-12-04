import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { BotId, EnvironmentId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";

export function useOpenBotChat() {
  const gt = useGT();
  const messages = useMessages();
  const selectDetail = useSelectWorkspaceDetail();
  const run = useAtomCommand(serverEnvironment.botsOpenPrimaryThread, { reportFailure: false });
  return async (environmentId: EnvironmentId, botId: BotId) => {
    const result = await run({ environmentId, input: { botId } });
    if (result._tag === "Success") {
      selectDetail({ name: "Thread", params: { environmentId, threadId: result.value.threadId } });
    } else if (!isAtomCommandInterrupted(result)) {
      Dialog.alert(
        gt`Could not open bot chat`,
        errorDisplayMessage(squashAtomCommandFailure(result), messages) ?? undefined,
      );
    }
  };
}
