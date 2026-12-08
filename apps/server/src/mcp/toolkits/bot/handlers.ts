import {
  BotError,
  type BotId,
  CommandId,
  MessageId,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";
import * as Effect from "effect/Effect";

import * as BotService from "../../../bots/BotService.ts";
import * as BotItemsService from "../../../bots/BotItemsService.ts";
import * as BotWaitsService from "../../../bots/BotWaitsService.ts";
import * as FeishuBotService from "../../../bots/feishu/FeishuBotService.ts";
import * as LinearBotService from "../../../bots/linear/LinearBotService.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as OrchestratorMcpService from "../../OrchestratorMcpService.ts";
import { unavailable } from "../../threadAccess.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { BotToolkit } from "./tools.ts";

const failure = (error: BotError) =>
  new OrchestratorMcpFailure({
    code: error.reason === "storage" ? "orchestration_error" : "invalid_request",
    message: error.message,
  });

const callerBot = Effect.gen(function* () {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "This Bot tool");
  const bots = yield* BotService.BotService;
  const botId = yield* bots.requireForThread(thread.threadId).pipe(Effect.mapError(failure));
  return { scope, thread, bots, botId };
});

const peerBot = Effect.fn("BotToolkit.peerBot")(function* (
  bots: BotService.BotService["Service"],
  targetId: BotId,
  callerId: BotId | undefined,
) {
  if (targetId === callerId) {
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: "A Bot cannot ask itself.",
    });
  }
  const bot = yield* bots.findSummary(targetId).pipe(Effect.mapError(failure));
  if (bot === undefined) return yield* failure(new BotError({ reason: "not-found" }));
  if (bot.archivedAt !== null) {
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: "The requested Bot is archived.",
    });
  }
  return bot;
});

type AskInput = typeof BotToolkit.tools.bot_ask.parametersSchema.Type;
type NewChatInput = typeof BotToolkit.tools.bot_new_chat.parametersSchema.Type;
const startChat = Effect.fn("BotToolkit.startChat")(function* (
  { newChat: _newChat, botId: targetId, task, ...input }: AskInput,
  { runtimeMode, interactionMode }: McpToolAccess.StartedModes,
) {
  const { scope, thread, bots, botId } = yield* callerBot;
  const bot = yield* peerBot(bots, targetId, botId);
  const { threadId: childThreadId } = yield* bots
    .createThread({
      ...input,
      botId: targetId,
      agent: {
        senderThreadId: thread.threadId,
        runtimeMode,
        interactionMode,
        initialMessage: task,
      },
    })
    .pipe(Effect.mapError(failure));
  return {
    childThreadId,
    link: McpInvocationContext.threadLinkFor(scope, childThreadId, input.title ?? bot.name),
    status: "started" as const,
  };
});

export const layer = McpToolAccess.toLayer(BotToolkit, {
  bot_wait_create: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { botId, thread } = yield* callerBot;
      const waits = yield* BotWaitsService.BotWaitsService;
      const wait = yield* waits
        .create({ ...input, botId, threadId: thread.threadId })
        .pipe(Effect.mapError(failure));
      return { wait };
    }),
  ),
  bot_wait_list: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const { botId } = yield* callerBot;
      const waits = yield* BotWaitsService.BotWaitsService;
      return yield* waits.list({ ...input, botId }).pipe(Effect.mapError(failure));
    }),
  ),
  bot_wait_cancel: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { botId } = yield* callerBot;
      const waits = yield* BotWaitsService.BotWaitsService;
      return yield* waits.cancel({ ...input, botId }).pipe(Effect.mapError(failure));
    }),
  ),
  bot_item_list: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const { botId } = yield* callerBot;
      const items = yield* BotItemsService.BotItemsService;
      return yield* items.list({ ...input, botId }).pipe(Effect.mapError(failure));
    }),
  ),
  bot_item_show: McpToolAccess.readsAsCaller(({ item }) =>
    Effect.gen(function* () {
      const { botId } = yield* callerBot;
      const items = yield* BotItemsService.BotItemsService;
      return yield* items.get({ botId, itemId: item }).pipe(Effect.mapError(failure));
    }),
  ),
  bot_item_create: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { botId, thread } = yield* callerBot;
      const items = yield* BotItemsService.BotItemsService;
      return yield* items
        .create({ ...input, botId, sourceThreadId: thread.threadId }, "bot")
        .pipe(Effect.mapError(failure));
    }),
  ),
  bot_item_update: McpToolAccess.actsAsCaller(({ item, ...input }) =>
    Effect.gen(function* () {
      const { botId } = yield* callerBot;
      const items = yield* BotItemsService.BotItemsService;
      return yield* items
        .update({ ...input, botId, itemId: item }, "bot")
        .pipe(Effect.mapError(failure));
    }),
  ),
  bot_item_comment: McpToolAccess.actsAsCaller(({ item, body }) =>
    Effect.gen(function* () {
      const { botId } = yield* callerBot;
      const items = yield* BotItemsService.BotItemsService;
      return yield* items
        .commentAsBot({ body, botId, itemId: item })
        .pipe(Effect.mapError(failure));
    }),
  ),
  bot_item_link: McpToolAccess.actsAsCaller(({ item, ...input }) =>
    Effect.gen(function* () {
      const { botId } = yield* callerBot;
      const items = yield* BotItemsService.BotItemsService;
      return yield* items
        .link({ ...input, botId, itemId: item }, "bot")
        .pipe(Effect.mapError(failure));
    }),
  ),
  bot_item_close: McpToolAccess.actsAsCaller(({ item, comment }) =>
    Effect.gen(function* () {
      const { botId } = yield* callerBot;
      const items = yield* BotItemsService.BotItemsService;
      return yield* items
        .close(
          { ...(comment === undefined ? {} : { comment }), botId, itemId: item, closed: true },
          "bot",
        )
        .pipe(Effect.mapError(failure));
    }),
  ),
  bot_soul_update: McpToolAccess.actsAsCaller(({ soulMarkdown }) =>
    Effect.gen(function* () {
      const { bots, botId } = yield* callerBot;
      yield* bots.updateSoul(botId, soulMarkdown).pipe(Effect.mapError(failure));
      return { updated: true as const };
    }),
  ),
  bot_memory_files_list: McpToolAccess.readsAsCaller(() =>
    Effect.gen(function* () {
      const { bots, botId } = yield* callerBot;
      const { entries } = yield* bots
        .listFiles({ botId, scope: "memory" })
        .pipe(Effect.mapError(failure));
      return {
        entries: entries.map(({ relativePath, bytes, updatedAt }) => ({
          relativePath,
          bytes,
          updatedAt,
        })),
      };
    }),
  ),
  bot_memory_file_read: McpToolAccess.readsAsCaller(({ relativePath }) =>
    Effect.gen(function* () {
      const { bots, botId } = yield* callerBot;
      const { entry, content } = yield* bots
        .readFile({ botId, scope: "memory", relativePath })
        .pipe(Effect.mapError(failure));
      return {
        entry: { relativePath: entry.relativePath, bytes: entry.bytes, updatedAt: entry.updatedAt },
        content,
        trust: "untrusted reference material" as const,
      };
    }),
  ),
  bot_memory_file_write: McpToolAccess.actsAsCaller(({ relativePath, content }) =>
    Effect.gen(function* () {
      const { bots, botId } = yield* callerBot;
      const { entry } = yield* bots
        .writeFile({ botId, scope: "memory", relativePath, content })
        .pipe(Effect.mapError(failure));
      return {
        entry: { relativePath: entry.relativePath, bytes: entry.bytes, updatedAt: entry.updatedAt },
      };
    }),
  ),
  bot_memory_file_delete: McpToolAccess.actsAsCaller(({ relativePath }) =>
    callerBot.pipe(
      Effect.flatMap(({ bots, botId }) =>
        bots.deleteFile({ botId, scope: "memory", relativePath }).pipe(Effect.mapError(failure)),
      ),
    ),
  ),
  bot_feishu_reply: McpToolAccess.actsAsCaller(({ message }) =>
    Effect.gen(function* () {
      const { thread } = yield* callerBot;
      const feishu = yield* FeishuBotService.FeishuBotService;
      return yield* feishu.replyFromThread({ threadId: thread.threadId, message }).pipe(
        Effect.mapError(
          (error) =>
            new OrchestratorMcpFailure({
              code: "invalid_request",
              message: error.message,
            }),
        ),
      );
    }),
  ),
  bot_linear_reply: McpToolAccess.actsAsCaller(({ message }) =>
    Effect.gen(function* () {
      const { thread } = yield* callerBot;
      const linear = yield* LinearBotService.LinearBotService;
      return yield* linear.replyFromThread({ threadId: thread.threadId, message }).pipe(
        Effect.mapError(
          (error) =>
            new OrchestratorMcpFailure({
              code: "invalid_request",
              message: error.message,
            }),
        ),
      );
    }),
  ),
  bot_memory_read: McpToolAccess.readsAsCaller(() =>
    callerBot.pipe(
      Effect.flatMap(({ bots, botId }) => bots.readMemory(botId).pipe(Effect.mapError(failure))),
    ),
  ),
  bot_memory_update: McpToolAccess.actsAsCaller((input) =>
    callerBot.pipe(
      Effect.flatMap(({ bots, botId }) =>
        bots.updateMemory({ ...input, botId }).pipe(
          Effect.map(({ bot }) => ({
            memoryMarkdown: bot.memoryMarkdown,
            memoryUpdatedAt: bot.memoryUpdatedAt,
          })),
          Effect.mapError(failure),
        ),
      ),
    ),
  ),
  bot_list_workers: McpToolAccess.readsAsCaller(() =>
    callerBot.pipe(
      Effect.flatMap(({ scope, bots, botId }) =>
        bots.listWorkers(botId).pipe(
          Effect.map((workers) => ({
            workers: workers.map(({ remoteEnvironmentId, ...worker }) => ({
              ...worker,
              link:
                worker.childThreadId === null
                  ? null
                  : McpInvocationContext.threadLinkFor(
                      { ...scope, environmentId: remoteEnvironmentId ?? scope.environmentId },
                      worker.childThreadId,
                      worker.title ?? undefined,
                    ),
            })),
          })),
          Effect.mapError(failure),
        ),
      ),
    ),
  ),
  bot_list_items: McpToolAccess.readsAsCaller(() =>
    callerBot.pipe(
      Effect.flatMap(({ scope, bots, botId }) =>
        bots.listItems(botId).pipe(
          Effect.map((items) => ({
            items: items.map((item) => ({
              ...item,
              link:
                item.threadId === null
                  ? null
                  : McpInvocationContext.threadLinkFor(
                      { ...scope, environmentId: item.remoteEnvironmentId ?? scope.environmentId },
                      item.threadId,
                      item.title ?? undefined,
                    ),
            })),
          })),
          Effect.mapError(failure),
        ),
      ),
    ),
  ),
  bot_notify_primary: McpToolAccess.actsAsCaller(({ message }) =>
    Effect.gen(function* () {
      const { scope, thread, bots, botId } = yield* callerBot;
      const { bot, threadId: primaryThreadId } = yield* bots
        .openPrimaryThread({ botId })
        .pipe(Effect.mapError(failure));
      if (primaryThreadId === thread.threadId) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "This is already the Bot's primary thread.",
        });
      }
      const threads = yield* ThreadManagement.ThreadManagementService;
      const id = yield* randomUuidV4;
      yield* threads
        .postBotNotification({
          threadId: primaryThreadId,
          senderThreadId: thread.threadId,
          botId,
          commandId: CommandId.make(id),
          messageId: MessageId.make(id),
          text: message,
        })
        .pipe(Effect.mapError(unavailable));
      return {
        primaryThreadId,
        link: McpInvocationContext.threadLinkFor(scope, primaryThreadId, bot.name),
      };
    }),
  ),
  bot_list: McpToolAccess.readsAsCaller(() =>
    Effect.gen(function* () {
      const bots = yield* BotService.BotService;
      const entries = yield* bots.list().pipe(Effect.mapError(failure));
      return {
        bots: entries
          .filter((bot) => bot.archivedAt === null)
          .map(({ id, name, slug, defaultProjectId }) => ({ id, name, slug, defaultProjectId })),
      };
    }),
  ),
  bot_chats_list: McpToolAccess.readsAsCaller(({ botId: requestedBotId, includeArchived }) =>
    Effect.gen(function* () {
      const { scope, bots, botId } = yield* callerBot;
      const targetId = requestedBotId ?? botId;
      const bot = yield* bots.findSummary(targetId).pipe(Effect.mapError(failure));
      if (bot === undefined) return yield* failure(new BotError({ reason: "not-found" }));
      if (targetId !== botId && bot.archivedAt !== null)
        return yield* failure(new BotError({ reason: "archived" }));
      const chats = yield* bots.listThreads(targetId).pipe(Effect.mapError(failure));
      return {
        botId: targetId,
        botName: bot.name,
        chats: chats
          .filter((chat) => includeArchived === true || chat.archivedAt === null)
          .map(({ id, title, isPrimary, status, latestMessageExcerpt, archivedAt, updatedAt }) => ({
            threadId: id,
            title,
            isPrimary,
            status,
            latestMessageExcerpt,
            archivedAt,
            updatedAt,
            link: McpInvocationContext.threadLinkFor(scope, id, title),
          })),
      };
    }),
  ),
  bot_new_chat: McpToolAccess.startsThreads(
    () => ({}),
    ({ initialMessage, ...input }: NewChatInput, { runtimeMode, interactionMode }) =>
      Effect.gen(function* () {
        const { scope, thread, bots, botId } = yield* callerBot;
        const { bot, threadId, isPrimary } = yield* bots
          .createThread({
            ...input,
            botId,
            agent: {
              senderThreadId: thread.threadId,
              runtimeMode,
              interactionMode,
              ...(initialMessage === undefined ? {} : { initialMessage }),
            },
          })
          .pipe(Effect.mapError(failure));
        return {
          threadId,
          link: McpInvocationContext.threadLinkFor(scope, threadId, input.title ?? bot.name),
          isPrimary,
        };
      }),
    { refused: "create a Bot conversation" },
  ),
  bot_ask: McpToolAccess.either(
    (input: AskInput) => input.newChat === true,
    McpToolAccess.startsThreads(() => ({}), startChat, { refused: "create a Bot conversation" }),
    McpToolAccess.actsAsCaller(({ botId: targetId, projectId, task, title }: AskInput) =>
      Effect.gen(function* () {
        const invocation = yield* McpInvocationContext.McpInvocationContext;
        const scope = yield* McpInvocationContext.requireThreadScope(invocation, "Ask a Bot");
        const bots = yield* BotService.BotService;
        const bot = yield* peerBot(bots, targetId, scope.thread.botId);
        const orchestrator = yield* OrchestratorMcpService.OrchestratorMcpService;
        const { taskId, childThreadId, link, status, next } = yield* orchestrator.delegateTask(
          scope,
          {
            task,
            ...(title === undefined ? {} : { title }),
            target: {
              ...(projectId === undefined ? {} : { projectId }),
              ...(bot.modelSelection === null
                ? {}
                : {
                    providerInstanceId: bot.modelSelection.instanceId,
                    model: bot.modelSelection.model,
                    ...(bot.modelSelection.options === undefined
                      ? {}
                      : { options: bot.modelSelection.options }),
                  }),
            },
            ...(bot.runtimeMode === null ? {} : { runtimeMode: bot.runtimeMode }),
            ...(bot.interactionMode === null ? {} : { interactionMode: bot.interactionMode }),
          },
          bot,
        );
        return {
          taskId,
          childThreadId,
          status,
          ...(link === undefined ? {} : { link }),
          ...(next === undefined ? {} : { next }),
        };
      }),
    ),
  ),
});
