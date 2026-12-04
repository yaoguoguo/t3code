import { AgentToolsListError, type AgentToolsListInput } from "@t3tools/contracts";
import { mergeThreadToolOverrides } from "@t3tools/shared/agentTools";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as BotService from "../bots/BotService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import { listAgentTools } from "./resolveAgentTools.ts";

export const make = Effect.gen(function* () {
  const threads = yield* ThreadManagement.ThreadManagementService;
  const bots = yield* BotService.BotService;
  const projects = yield* ProjectService.ProjectService;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const settings = yield* ServerSettings.ServerSettingsService;
  const list = Effect.fn("AgentToolsService.list")(function* (input: AgentToolsListInput) {
    const thread =
      input.threadId === undefined
        ? undefined
        : (yield* threads
            .getThreadRecords(input.threadId, [])
            .pipe(
              Effect.mapError(
                (cause) =>
                  new AgentToolsListError({ message: "Couldn't read thread tools.", cause }),
              ),
            )).thread;
    const botId = input.botId ?? thread?.botId;
    const bot =
      botId == null
        ? undefined
        : yield* bots
            .findSummary(botId)
            .pipe(
              Effect.mapError(
                (cause) => new AgentToolsListError({ message: "Couldn't read Bot tools.", cause }),
              ),
            );
    const projectId = input.projectId ?? thread?.projectId ?? bot?.defaultProjectId ?? null;
    const cwd =
      (thread?.projectId === projectId ? thread?.worktreePath : undefined) ??
      (projectId === null
        ? undefined
        : Option.getOrUndefined(
            Option.map(
              yield* projects.getById(projectId).pipe(Effect.orElseSucceed(() => Option.none())),
              (project) => project.workspaceRoot,
            ),
          ));
    if (cwd !== undefined) {
      const scanCwd = yield* projects.workspaceScanDirectory(cwd);
      yield* Effect.forEach(
        (yield* providers.getProviders).filter((provider) => provider.enabled),
        (provider) =>
          providers.refreshWorkspaceSnapshot({ instanceId: provider.instanceId, cwd, scanCwd }),
        { concurrency: "unbounded", discard: true },
      );
    }
    return listAgentTools({
      settings: yield* settings.getSettings,
      projectId,
      overrides: mergeThreadToolOverrides(bot?.toolOverrides, thread?.toolOverrides),
      providers: yield* providers.getProviders,
      cwd,
    });
  });
  return { list };
});
