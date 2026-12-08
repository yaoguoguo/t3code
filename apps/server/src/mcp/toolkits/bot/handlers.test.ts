import { expect, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import {
  BotError,
  type BotFileEntry,
  BotId,
  EnvironmentId,
  NodeId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as BotService from "../../../bots/BotService.ts";
import * as BotItemsService from "../../../bots/BotItemsService.ts";
import * as BotWaitsService from "../../../bots/BotWaitsService.ts";
import * as BotWaitPullRequestProbe from "../../../bots/BotWaitPullRequestProbe.ts";
import * as ProjectionStore from "../../../orchestration-v2/ProjectionStore.ts";
import * as Sqlite from "../../../persistence/Sqlite.ts";
import * as FeishuBotService from "../../../bots/feishu/FeishuBotService.ts";
import * as LinearBotService from "../../../bots/linear/LinearBotService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as McpToolAccessTestkit from "../../McpToolAccess.testkit.ts";
import * as OrchestratorMcpService from "../../OrchestratorMcpService.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ThreadLaunch from "../../../orchestration-v2/ThreadLaunchService.ts";
import * as ManagedProjectFolders from "../../../project/ManagedProjectFolders.ts";
import * as ProjectStore from "../../../orchestration-v2/ProjectStore.ts";
import * as ProviderRegistry from "../../../provider/ProviderRegistry.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import * as BotHandlers from "./handlers.ts";
import { BotToolkit } from "./tools.ts";

const botId = BotId.make("bound-bot");
const boundThread = ThreadId.make("bound-thread");
const workerThread = ThreadId.make("worker-thread");
const timestamp = "2026-01-01T00:00:00.000Z";

const scopeFor = (threadId: ThreadId, readOnly = false) =>
  Layer.succeed(McpInvocationContext.McpInvocationContext, {
    environmentId: EnvironmentId.make("environment:bot-test"),
    requestNamespace: "bot-test",
    thread: {
      threadId,
      providerInstanceId: ProviderInstanceId.make("codex"),
      providerSessionId: "session",
      readOnly,
      ...(threadId === boundThread ? { botId } : {}),
    },
    client: undefined,
    capabilities: new Set(["orchestration" as const]),
    issuedAt: 0,
  });

const execute = Effect.gen(function* () {
  const toolkit = yield* BotToolkit;
  const read = yield* toolkit.handle("bot_memory_read", {}).pipe(Stream.unwrap, Stream.runCollect);
  const update = yield* toolkit
    .handle("bot_memory_update", { content: "next", mode: "append" })
    .pipe(Stream.unwrap, Stream.runCollect);
  const workers = yield* toolkit
    .handle("bot_list_workers", {})
    .pipe(Stream.unwrap, Stream.runCollect);
  const items = yield* toolkit.handle("bot_list_items", {}).pipe(Stream.unwrap, Stream.runCollect);
  return [read.at(-1)?.result, update.at(-1)?.result, workers.at(-1)?.result, items.at(-1)?.result];
});

it.effect(
  "collaborates on persisted items from the bound thread without granting writes in look-around",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO bots (id, name, slug, created_at, updated_at)
      VALUES (${botId}, 'Bound Bot', 'bound-bot', ${timestamp}, ${timestamp})`;
      const bots = Layer.mock(BotService.BotService)({
        requireForThread: () => Effect.succeed(botId),
        findSummary: () =>
          Effect.succeed({
            id: botId,
            name: "Bound Bot",
            slug: "bound-bot",
            defaultProjectId: null,
            modelSelection: null,
            runtimeMode: null,
            interactionMode: null,
            primaryThreadId: null,
            archivedAt: null,
            createdAt: timestamp,
            updatedAt: timestamp,
          }),
      });
      const projection = Layer.mock(ProjectionStore.ProjectionStoreV2)({
        findThread: (id) =>
          Effect.succeed({
            ...McpToolAccessTestkit.idleThreadProjection(McpToolAccessTestkit.liveThreadShell(id))
              .thread,
            botId,
          }),
      });
      const items = BotItemsService.layer.pipe(Layer.provideMerge(bots), Layer.provide(projection));
      const services = BotWaitsService.layer.pipe(
        Layer.provideMerge(items),
        Layer.provide(projection),
        Layer.provide(Layer.mock(BotWaitPullRequestProbe.BotWaitPullRequestProbe)({})),
        Layer.merge(McpToolAccessTestkit.liveThreadsLayer),
      );
      yield* Effect.gen(function* () {
        const toolkit = yield* BotToolkit;
        const call = <Name extends keyof typeof BotToolkit.tools>(
          name: Name,
          input: Parameters<typeof toolkit.handle<Name>>[1],
          readOnly = false,
        ) =>
          toolkit.handle(name, input).pipe(
            Stream.unwrap,
            Stream.runCollect,
            Effect.map((parts) => parts.at(-1)?.result),
            Effect.provide(scopeFor(boundThread, readOnly)),
          );
        const create = { title: "Needs review", status: "needs_you" } as const;
        const key = { item: "#1" };
        const edit = { ...key, status: "waiting" } as const;
        const comment = { ...key, body: "Artifact ready." };
        const link = { ...key, kind: "url", ref: "https://example.com/report" } as const;
        expect(yield* call("bot_item_create", create)).toMatchObject({
          item: { number: 1, sourceThreadId: boundThread },
          events: [{ kind: "created", actor: "bot" }],
        });
        expect(yield* call("bot_item_list", {}, true)).toMatchObject({ items: [{ number: 1 }] });
        expect(yield* call("bot_item_update", edit)).toMatchObject({ item: { status: "waiting" } });
        yield* call("bot_item_comment", comment);
        yield* call("bot_item_link", link);
        expect(yield* call("bot_item_show", key, true)).toMatchObject({
          item: { links: [{ ref: link.ref }] },
          events: expect.arrayContaining([
            expect.objectContaining({ kind: "comment", body: comment.body, actor: "bot" }),
          ]),
        });
        const denied = { message: "This thread is running in read-only look-around mode." };
        expect(yield* call("bot_item_create", create, true)).toMatchObject(denied);
        expect(yield* call("bot_item_update", edit, true)).toMatchObject(denied);
        expect(yield* call("bot_item_comment", comment, true)).toMatchObject(denied);
        expect(yield* call("bot_item_link", link, true)).toMatchObject(denied);
        expect(yield* call("bot_item_close", key, true)).toMatchObject(denied);
        const waitInput = {
          kind: "timer",
          prompt: "Check the artifact.",
          item: "#1",
          delayMinutes: 5,
        } as const;
        expect(yield* call("bot_wait_create", waitInput, true)).toMatchObject(denied);
        expect(yield* call("bot_wait_list", {}, true)).toEqual({ waits: [] });
        expect(yield* call("bot_wait_create", waitInput)).toMatchObject({
          wait: { botId, threadId: boundThread, itemNumber: 1, status: "waiting" },
        });
        const waits = yield* (yield* BotWaitsService.BotWaitsService).list({ botId });
        const waitId = waits.waits[0]!.id;
        expect(yield* call("bot_wait_list", {}, true)).toMatchObject({ waits: [{ id: waitId }] });
        expect(yield* call("bot_wait_cancel", { waitId }, true)).toMatchObject(denied);
        expect(yield* call("bot_wait_cancel", { waitId })).toMatchObject({
          wait: { status: "cancelled" },
        });
        expect(yield* call("bot_wait_list", {}, true)).toEqual({ waits: [] });
        expect(yield* call("bot_item_close", key)).toMatchObject({ item: { status: "done" } });
        expect(yield* call("bot_item_list", {})).toEqual({ items: [] });
      }).pipe(
        Effect.provide(
          McpToolAccess.HandlersLayer.layer(BotHandlers.layer).pipe(Layer.provideMerge(services)),
        ),
      );
    }).pipe(Effect.provide(Layer.merge(Sqlite.layerMemory, NodeCrypto.layer))),
);

it.effect(
  "reads topic files in look-around but restricts writes and SOUL updates to writable Bot threads",
  () =>
    Effect.gen(function* () {
      const entry: BotFileEntry = {
        scope: "memory",
        relativePath: "decisions.md",
        name: "decisions.md",
        isDirectory: false,
        bytes: 3,
        updatedAt: timestamp,
      };
      const keys = { botId, scope: "memory", relativePath: "decisions.md" };
      const services = Layer.mergeAll(
        McpToolAccessTestkit.liveThreadsLayer,
        Layer.mock(BotService.BotService)({
          requireForThread: () => Effect.succeed(botId),
          listFiles: (input) =>
            Effect.sync(() => {
              expect(input).toEqual({ botId, scope: "memory" });
              return { homePath: "/bots/bound-bot/files", entries: [entry] };
            }),
          readFile: (input) =>
            Effect.sync(() => {
              expect(input).toEqual(keys);
              return { entry, content: "UTC" };
            }),
          writeFile: (input) =>
            Effect.sync(() => {
              expect(input).toEqual({ ...keys, content: "UTC" });
              return { entry };
            }),
          deleteFile: (input) =>
            Effect.sync(() => {
              expect(input).toEqual(keys);
              return { relativePath: entry.relativePath };
            }),
          updateSoul: (id, markdown) =>
            Effect.sync(() => {
              expect([id, markdown]).toEqual([botId, "Prioritize sound evidence."]);
            }),
        }),
      );
      const handlers = McpToolAccess.HandlersLayer.layer(BotHandlers.layer).pipe(
        Layer.provideMerge(services),
      );
      yield* Effect.gen(function* () {
        const toolkit = yield* BotToolkit;
        const call = <Name extends keyof typeof BotToolkit.tools>(
          name: Name,
          input: Parameters<typeof toolkit.handle<Name>>[1],
          readOnly = false,
        ) =>
          toolkit.handle(name, input).pipe(
            Stream.unwrap,
            Stream.runCollect,
            Effect.map((parts) => parts.at(-1)?.result),
            Effect.provide(scopeFor(boundThread, readOnly)),
          );
        const relativePath = entry.relativePath;
        const soul = { soulMarkdown: "Prioritize sound evidence." };
        expect(yield* call("bot_memory_files_list", {}, true)).toEqual({
          entries: [{ relativePath, bytes: 3, updatedAt: timestamp }],
        });
        expect(yield* call("bot_memory_file_read", { relativePath }, true)).toMatchObject({
          content: "UTC",
          trust: "untrusted reference material",
        });
        expect(
          yield* call("bot_memory_file_write", { relativePath, content: "UTC" }),
        ).toMatchObject({ entry: { relativePath } });
        expect(yield* call("bot_memory_file_delete", { relativePath })).toEqual({ relativePath });
        expect(yield* call("bot_soul_update", soul)).toEqual({ updated: true });
        const denied = { message: "This thread is running in read-only look-around mode." };
        expect(yield* call("bot_soul_update", { soulMarkdown: "blocked" }, true)).toMatchObject(
          denied,
        );
        expect(
          yield* call("bot_memory_file_write", { relativePath, content: "blocked" }, true),
        ).toMatchObject(denied);
        expect(
          yield* call("bot_memory_file_delete", { relativePath: "blocked.md" }, true),
        ).toMatchObject(denied);
      }).pipe(Effect.provide(handlers));
    }),
);

it.effect("scopes memory, workers, and items to the calling thread's Bot", () =>
  Effect.gen(function* () {
    const services = Layer.mergeAll(
      McpToolAccessTestkit.liveThreadsLayer,
      Layer.mock(BotService.BotService)({
        requireForThread: (id) =>
          id === boundThread
            ? Effect.succeed(botId)
            : Effect.fail(new BotError({ reason: "not-bound" })),
        readMemory: (id) =>
          Effect.sync(() => {
            expect(id).toBe(botId);
            return { memoryMarkdown: "previous", memoryUpdatedAt: timestamp };
          }),
        updateMemory: (input) =>
          Effect.sync(() => {
            expect(input).toEqual({ botId, content: "next", mode: "append" });
            return {
              bot: {
                id: botId,
                name: "Bot",
                slug: "bot",
                defaultProjectId: null,
                modelSelection: null,
                runtimeMode: null,
                interactionMode: null,
                primaryThreadId: boundThread,
                archivedAt: null,
                createdAt: timestamp,
                updatedAt: timestamp,
                soulMarkdown: "",
                memoryMarkdown: "previousnext",
                memoryUpdatedAt: timestamp,
                memoryRevisions: [],
              },
            };
          }),
        listWorkers: (id) =>
          Effect.sync(() => {
            expect(id).toBe(botId);
            return [
              {
                taskId: NodeId.make("task"),
                childThreadId: workerThread,
                title: "Worker",
                status: "running" as const,
                branch: "bot-work",
                worktreePath: "/work/bot",
                updatedAt: timestamp,
                remoteEnvironmentId: null,
              },
            ];
          }),
        listItems: (id) =>
          Effect.sync(() => {
            expect(id).toBe(botId);
            return [
              {
                id: "thread:worker-thread",
                threadId: workerThread,
                remoteEnvironmentId: null,
                kind: "thread",
                bucket: "needs_you",
                taskId: null,
                title: "Review",
                status: "completed",
                branch: null,
                worktreePath: null,
                pendingRequestKind: null,
                hasProposedPlan: true,
                pullRequests: [],
                updatedAt: timestamp,
              },
            ];
          }),
      }),
    );
    const handlers = McpToolAccess.HandlersLayer.layer(BotHandlers.layer).pipe(
      Layer.provideMerge(services),
    );
    const [read, update, workers, items] = yield* execute.pipe(
      Effect.provide(handlers.pipe(Layer.provideMerge(scopeFor(boundThread)))),
    );
    expect(items).toMatchObject({
      items: [{ bucket: "needs_you", link: expect.stringContaining("worker-thread") }],
    });
    expect(read).toEqual({ memoryMarkdown: "previous", memoryUpdatedAt: timestamp });
    expect(update).toEqual({ memoryMarkdown: "previousnext", memoryUpdatedAt: timestamp });
    expect(workers).toMatchObject({
      workers: [
        {
          childThreadId: workerThread,
          status: "running",
          link: expect.stringContaining("worker-thread"),
        },
      ],
    });
    const unbound = yield* execute.pipe(
      Effect.provide(handlers.pipe(Layer.provideMerge(scopeFor(ThreadId.make("unbound"))))),
    );
    for (const result of unbound)
      expect(result).toMatchObject({
        code: "invalid_request",
        message: "This thread is not bound to a Bot.",
      });
  }),
);

it.effect("only advertises Bot tools to Bot thread credentials", () =>
  Effect.gen(function* () {
    const enabled = Effect.sync(McpInvocationContext.hiddenOutsideBotThreads);
    expect(yield* enabled.pipe(Effect.provide(scopeFor(boundThread)))).toBe(true);
    expect(yield* enabled.pipe(Effect.provide(scopeFor(ThreadId.make("unbound"))))).toBe(false);
    expect(yield* enabled).toBe(false);
  }),
);

it.effect(
  "discovers peers, delegates as the peer, and only allows notifications in read-only look-around",
  () =>
    Effect.gen(function* () {
      const peerId = BotId.make("peer");
      const archivedId = BotId.make("archived");
      const projectId = ProjectId.make("project:chat");
      const chatThread = ThreadId.make("new-chat");
      const primaryThreadId = ThreadId.make("primary");
      const peer = {
        id: peerId,
        name: "Peer",
        slug: "peer",
        defaultProjectId: null,
        modelSelection: null,
        runtimeMode: null,
        interactionMode: null,
        primaryThreadId: null,
        archivedAt: null,
        createdAt: timestamp,
        updatedAt: timestamp,
        soulMarkdown: "",
        memoryMarkdown: "",
        memoryUpdatedAt: null,
        memoryRevisions: [],
      };
      const caller = { ...peer, id: botId, primaryThreadId };
      const taskId = NodeId.make("task:peer");
      const regularThread = ThreadId.make("regular");
      const calls: string[] = [];
      const services = Layer.mergeAll(
        Layer.mock(FeishuBotService.FeishuBotService)({
          replyFromThread: (input) =>
            Effect.sync(() => {
              expect(input).toEqual({ threadId: boundThread, message: "Reply externally." });
              calls.push("feishu");
              return { messageId: "message", externalChatId: "chat" };
            }),
        }),
        Layer.mock(LinearBotService.LinearBotService)({
          replyFromThread: (input) =>
            Effect.sync(() => {
              expect(input).toEqual({ threadId: boundThread, message: "Reply to Linear." });
              calls.push("linear");
              return { commentId: "comment", issueIdentifier: "ENG-17" };
            }),
        }),
        Layer.mock(OrchestratorMcpService.OrchestratorMcpService)({
          delegateTask: (scope, input, bot) =>
            Effect.sync(() => {
              expect([boundThread, regularThread]).toContain(scope.thread?.threadId);
              expect(input.task).toBe("Check this.");
              if (input.target?.projectId !== undefined) {
                expect(input.target.projectId).toBe(projectId);
                calls.push("delegate-target");
              }
              expect(bot?.id).toBe(peerId);
              calls.push("delegate");
              return {
                taskId,
                childThreadId: workerThread,
                link: "thread-link",
                status: "running",
              } as never;
            }),
        }),
        Layer.mock(ThreadManagement.ThreadManagementService)({
          getThreadShell: (id) => Effect.succeed(McpToolAccessTestkit.liveThreadShell(id)),
          postBotNotification: (input) =>
            Effect.sync(() => {
              expect(input).toMatchObject({
                threadId: primaryThreadId,
                senderThreadId: boundThread,
                botId,
                text: "Needs attention.",
              });
              calls.push("notification");
            }),
        }),
        Layer.mock(ThreadLaunch.ThreadLaunchService)({}),
        Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({ namedProjectsRoot: "/projects" }),
        Layer.mock(ProjectStore.ProjectStoreV2)({}),
        Layer.mock(ProviderRegistry.ProviderRegistry)({}),
        ServerSettings.layerTest(),
        Layer.mock(BotService.BotService)({
          requireForThread: () => Effect.succeed(botId),
          list: () => Effect.succeed([peer, { ...peer, id: archivedId, archivedAt: timestamp }]),
          findSummary: (id) =>
            Effect.succeed(
              id === archivedId
                ? { ...peer, id, archivedAt: timestamp }
                : id === peerId
                  ? peer
                  : caller,
            ),
          listThreads: (id) =>
            Effect.succeed(
              [null, timestamp].map((archivedAt) => ({
                id: archivedAt === null ? primaryThreadId : workerThread,
                projectId,
                title: id === peerId ? "Peer chat" : "Own chat",
                status: "idle" as const,
                isPrimary: id !== peerId && archivedAt === null,
                readOnly: false,
                settled: false,
                latestMessageExcerpt: null,
                archivedAt,
                createdAt: timestamp,
                updatedAt: timestamp,
              })),
            ),
          get: ({ botId: id }) => Effect.succeed({ bot: id === peerId ? peer : caller }),
          createThread: (input) =>
            Effect.sync(() => {
              calls.push(`chat:${input.botId}:${input.agent?.initialMessage ?? ""}`);
              if (input.agent?.initialMessage !== undefined)
                expect(input.projectId).toBe(projectId);
              expect(input.agent?.senderThreadId).toBe(boundThread);
              return {
                bot: input.botId === peerId ? peer : caller,
                threadId: chatThread,
                isPrimary: input.setAsPrimary === true,
              };
            }),
          openPrimaryThread: () =>
            Effect.succeed({ bot: caller, threadId: primaryThreadId, created: false }),
          updateMemory: () => Effect.die("read-only threads must not mutate memory"),
        }),
      );
      const handlers = McpToolAccess.HandlersLayer.layer(BotHandlers.layer).pipe(
        Layer.provideMerge(services),
      );
      const toolResults = yield* Effect.gen(function* () {
        const toolkit = yield* BotToolkit;
        const result = <Name extends keyof typeof BotToolkit.tools>(
          name: Name,
          params: Parameters<typeof toolkit.handle<Name>>[1],
          threadId: ThreadId,
          readOnly: boolean,
        ) =>
          toolkit.handle(name, params).pipe(
            Stream.unwrap,
            Stream.runCollect,
            Effect.map((parts) => parts.at(-1)?.result),
            Effect.provide(scopeFor(threadId, readOnly)),
          );
        return yield* Effect.all([
          result("bot_list", {}, boundThread, true),
          result("bot_ask", { botId: peerId, task: "Check this." }, boundThread, false),
          result("bot_list", {}, regularThread, false),
          result("bot_ask", { botId: peerId, task: "Check this." }, regularThread, false),
          result("bot_ask", { botId, task: "Check this." }, boundThread, false),
          result("bot_ask", { botId: peerId, task: "Check this." }, boundThread, true),
          result("bot_memory_update", { content: "blocked" }, boundThread, true),
          result("bot_notify_primary", { message: "Needs attention." }, boundThread, true),
          result("bot_notify_primary", { message: "Needs attention." }, primaryThreadId, false),
          result("bot_feishu_reply", { message: "Reply externally." }, boundThread, true),
          result("bot_feishu_reply", { message: "Reply externally." }, boundThread, false),
          result("bot_linear_reply", { message: "Reply to Linear." }, boundThread, true),
          result("bot_linear_reply", { message: "Reply to Linear." }, boundThread, false),
          result("bot_chats_list", {}, boundThread, true),
          result("bot_chats_list", { botId: peerId, includeArchived: true }, boundThread, false),
          result("bot_chats_list", { botId: archivedId }, boundThread, false),
          result("bot_new_chat", { initialMessage: "Blocked." }, boundThread, true),
          result("bot_new_chat", {}, boundThread, false),
          result(
            "bot_new_chat",
            { projectId, initialMessage: "Start fresh.", setAsPrimary: true },
            boundThread,
            false,
          ),
          result("bot_ask", { botId: peerId, projectId, task: "Check this." }, boundThread, false),
          result(
            "bot_ask",
            { botId: peerId, projectId, newChat: true, task: "Independent review." },
            boundThread,
            false,
          ),
        ]);
      }).pipe(Effect.provide(handlers));
      expect(toolResults).toMatchObject([
        { bots: [{ id: peerId, name: "Peer", slug: "peer", defaultProjectId: null }] },
        { taskId, childThreadId: workerThread, status: "running" },
        { bots: [{ id: peerId }] },
        { taskId, childThreadId: workerThread, status: "running" },
        { message: "A Bot cannot ask itself." },
        { message: "This thread is running in read-only look-around mode." },
        { message: "This thread is running in read-only look-around mode." },
        { primaryThreadId },
        { message: "This is already the Bot's primary thread." },
        { message: "This thread is running in read-only look-around mode." },
        { messageId: "message", externalChatId: "chat" },
        { message: "This thread is running in read-only look-around mode." },
        { commentId: "comment", issueIdentifier: "ENG-17" },
        {
          botId,
          chats: [
            {
              threadId: primaryThreadId,
              title: "Own chat",
              isPrimary: true,
              link: expect.any(String),
            },
          ],
        },
        {
          botId: peerId,
          chats: [
            { title: "Peer chat", archivedAt: null },
            { title: "Peer chat", archivedAt: timestamp },
          ],
        },
        { message: "Unarchive the Bot before opening its thread." },
        { message: "This thread is running in read-only look-around mode." },
        { threadId: chatThread, link: expect.any(String), isPrimary: false },
        { threadId: chatThread, link: expect.any(String), isPrimary: true },
        { taskId, childThreadId: workerThread, status: "running" },
        { childThreadId: chatThread, link: expect.any(String), status: "started" },
      ]);
      expect(calls).toEqual([
        "delegate",
        "delegate",
        "notification",
        "feishu",
        "linear",
        `chat:${botId}:`,
        `chat:${botId}:Start fresh.`,
        "delegate-target",
        "delegate",
        `chat:${peerId}:Independent review.`,
      ]);
    }),
);
