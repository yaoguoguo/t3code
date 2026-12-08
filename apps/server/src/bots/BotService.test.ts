import { assert, it } from "@effect/vitest";
import {
  BotId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type BotThreadSummary,
} from "@t3tools/contracts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Effect from "effect/Effect";
import * as DateTime from "effect/DateTime";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as SqlClient from "effect/sql/SqlClient";

import { ServerConfig } from "../config.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as BotService from "./BotService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import { secretName } from "./feishu/feishuStorage.ts";
import { secretName as linearSecretName } from "./linear/linearStorage.ts";

const infrastructure = Layer.mergeAll(
  ServerConfig.layerTest(process.cwd(), { prefix: "bot-test-" }),
  Sqlite.layerMemory,
).pipe(Layer.provideMerge(NodeServices.layer), Layer.provideMerge(NodeCrypto.layer));

const history = [null, "2026-01-01T01:00:00.000Z"].map((archivedAt, index): BotThreadSummary => ({
  id: ThreadId.make(`bot-chat-${index}`),
  projectId: ProjectId.make("bot-project"),
  title: "Bot chat",
  status: "idle",
  isPrimary: false,
  readOnly: false,
  settled: false,
  latestMessageExcerpt: null,
  archivedAt,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
}));

const layer = BotService.layer.pipe(
  Layer.provide(
    Layer.mock(ProjectionStore.ProjectionStoreV2)({
      listBotThreads: () => Effect.succeed(history),
      listBotRecentConversation: (_id, since) =>
        Effect.succeed(since === null ? "user: Use UTC." : ""),
      getBotAutoTidyEligibility: (id, since) =>
        Effect.succeed({
          hasNewMessages: since === null || id === "daily",
          hasActiveRun: id === "busy",
          lastActivityAt: id === "recent" ? "2026-01-01T00:46:00.000Z" : "2026-01-01T00:45:00.000Z",
        }),
    }),
  ),
  Layer.provideMerge(ServerSecretStore.layer),
  Layer.provideMerge(infrastructure),
);

it.layer(layer)("BotService", (it) => {
  it.effect("creates Home and keeps topic contents out of turn context", () =>
    Effect.gen(function* () {
      const bots = yield* BotService.BotService;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { botsDir } = yield* ServerConfig;
      const { bot } = yield* bots.upsert({ name: "Home" });
      const botId = bot.id;
      const home = path.join(botsDir, botId);
      assert.equal(bot.homePath, home);
      assert.equal((yield* fs.stat(home)).type, "Directory");
      assert.isFalse(yield* fs.exists(path.join(home, "files")));
      const snapshot = yield* bots.subscribe().pipe(Stream.runHead);
      assert.equal(snapshot._tag === "Some" && snapshot.value.bots[0]?.homePath, home);
      const file = { botId, scope: "memory" as const, relativePath: "preferences.md" };
      yield* bots.writeFile({ ...file, content: "Topic body" });
      assert.equal((yield* bots.readFile(file)).content, "Topic body");
      const context = yield* bots.buildTurnContext(botId);
      assert.include(context.memory, "preferences.md");
      assert.notInclude(context.memory, "Topic body");
      assert.include(context.instructions, "## First run");
      yield* bots.updateSoul(botId, "Work in UTC.");
      assert.notInclude((yield* bots.buildTurnContext(botId)).instructions, "## First run");
      assert.equal((yield* bots.get({ botId })).bot.soulMarkdown, "Work in UTC.");
      yield* bots.deleteFile(file);
      assert.isEmpty((yield* bots.listFiles({ botId, scope: "memory" })).entries);
    }),
  );
  it.effect("starts a standalone Bot on scratch even when it is the only project", () =>
    Effect.gen(function* () {
      const bots = yield* BotService.BotService;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { botsDir } = yield* ServerConfig;
      const projectId = ProjectId.make("scratch");
      const overrideProjectId = ProjectId.make("code-project");
      const threadId = ThreadId.make("standalone-primary");
      const replacementThreadId = ThreadId.make("replacement-primary");
      const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "example" };
      const { bot } = yield* bots.upsert({ name: "Standalone", modelSelection });
      let scratchCreated = false;
      const provideLaunchServices = Effect.provide(
        Layer.mergeAll(
          ServerSettings.layerTest(),
          Layer.mock(ProviderRegistry.ProviderRegistry)({}),
          Layer.mock(ThreadManagement.ThreadManagementService)({}),
          Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
            namedProjectsRoot: "/projects",
            ensureScratchProject: Effect.sync(() => {
              scratchCreated = true;
              return { projectId };
            }),
          }),
          Layer.mock(ProjectStore.ProjectStoreV2)({
            list: () => Effect.succeed([]),
            get: (id) =>
              (scratchCreated && id === projectId) || id === overrideProjectId
                ? Effect.succeedSome({
                    projectId: id,
                    title: "No project",
                    workspaceRoot: id === projectId ? "/scratch" : "/code",
                    defaultModelSelection: null,
                    defaultThreadEnvMode: null,
                    hasCustomTitle: false,
                    autoPull: false,
                    faviconPath: null,
                    projectIcon: null,
                    scripts: [],
                    trackedFolders: [],
                    archivedAt: null,
                    pinnedAt: null,
                    createdAt: bot.createdAt,
                    updatedAt: bot.updatedAt,
                    deletedAt: null,
                  })
                : Effect.succeedNone,
          }),
          Layer.mock(ThreadLaunch.ThreadLaunchService)({
            launch: (input) =>
              Effect.gen(function* () {
                assert.equal(input.botId, bot.id);
                assert.isTrue(yield* fs.exists(path.join(botsDir, bot.id, "SOUL.md")));
                assert.isTrue(yield* fs.exists(path.join(botsDir, bot.id, "memory")));
                return {
                  threadId: input.projectId === projectId ? threadId : replacementThreadId,
                  resumed: false,
                  projection: {} as never,
                };
              }).pipe(Effect.orDie),
          }),
        ),
      );
      assert.equal(
        (yield* bots.openPrimaryThread({ botId: bot.id }).pipe(provideLaunchServices)).threadId,
        threadId,
      );
      assert.include(
        (yield* bots.buildTurnContext(bot.id, { threadId })).instructions,
        "## First run",
      );
      assert.notInclude(
        (yield* bots.buildTurnContext(bot.id, { threadId, readOnly: true })).instructions,
        "## First run",
      );
      yield* bots.markFirstRunCompleted(bot.id, ThreadId.make("secondary"));
      assert.isNull((yield* bots.get({ botId: bot.id })).bot.firstRunCompletedAt);
      yield* bots.markFirstRunCompleted(bot.id, threadId);
      assert.isString((yield* bots.get({ botId: bot.id })).bot.firstRunCompletedAt);
      assert.notInclude(
        (yield* bots.buildTurnContext(bot.id, { threadId })).instructions,
        "## First run",
      );
      const request = { botId: bot.id, projectId: overrideProjectId, setAsPrimary: true };
      const rotated = yield* bots.createThread(request).pipe(provideLaunchServices);
      assert.equal(rotated.threadId, replacementThreadId);
      assert.isTrue(rotated.isPrimary);
      assert.include((yield* bots.get({ botId: bot.id })).bot, {
        primaryThreadId: replacementThreadId,
        defaultProjectId: null,
      });
      yield* bots.setArchived({ botId: bot.id, archived: true });
      assert.include(yield* bots.createThread(request).pipe(provideLaunchServices, Effect.flip), {
        reason: "archived",
      });
    }),
  );
  it.effect("caps topic count and UTF-8 size without blocking updates at the limit", () =>
    Effect.gen(function* () {
      const bots = yield* BotService.BotService;
      const { bot } = yield* bots.upsert({ name: "Limits" });
      const key = { botId: bot.id, scope: "memory" as const };
      const oversized = "文".repeat(12_000);
      assert.equal(
        (yield* Effect.flip(
          bots.writeFile({ ...key, relativePath: "large.md", content: oversized }),
        )).reason,
        "too-large",
      );
      assert.equal((yield* Effect.flip(bots.updateSoul(bot.id, oversized))).reason, "too-large");
      for (let index = 0; index < 50; index++) {
        yield* bots.writeFile({ ...key, relativePath: `topic-${index}.md`, content: "Initial" });
      }
      assert.equal((yield* bots.get({ botId: bot.id })).bot.memoryFileCount, 50);
      assert.equal(
        (yield* Effect.flip(bots.writeFile({ ...key, relativePath: "next.md", content: "" })))
          .reason,
        "memory-file-limit",
      );
      const file = { ...key, relativePath: "topic-0.md" };
      yield* bots.writeFile({ ...file, content: "Updated" });
      assert.equal((yield* bots.readFile(file)).content, "Updated");
      yield* bots.deleteFile(file);
      yield* bots.writeFile({ ...key, relativePath: "next.md", content: "Now fits" });
    }),
  );
  it.effect("lists nested Home text files and rejects unsafe paths and symlinks", () =>
    Effect.gen(function* () {
      const bots = yield* BotService.BotService;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { bot } = yield* bots.upsert({ name: "Paths" });
      const home = yield* bots.ensureHomeDirectory(bot.id);
      const key = { botId: bot.id, scope: "files" as const };
      const outside = path.join(path.dirname(home), "SOUL.md");
      const note = { ...key, relativePath: "notes/report.md" };
      yield* bots.writeFile({ ...note, content: "Report" });
      assert.deepEqual(
        (yield* bots.listFiles(key)).entries.map(({ name, isDirectory }) => [name, isDirectory]),
        [
          ["memory", true],
          ["notes", true],
          ["MEMORY.md", false],
          ["SOUL.md", false],
        ],
      );
      assert.equal(
        (yield* bots.listFiles({ ...key, subpath: "notes" })).entries[0]?.relativePath,
        note.relativePath,
      );
      yield* fs.symlink(outside, path.join(home, "link.md"));
      yield* fs.symlink(path.dirname(home), path.join(home, "alias"));
      yield* fs.makeDirectory(path.join(home, "memory-revisions"));
      yield* fs.writeFileString(path.join(home, "MEMORY.md.aborted.tmp"), "Temp");
      assert.sameMembers(
        (yield* bots.listFiles(key)).entries.map(({ name }) => name),
        ["memory", "notes", "MEMORY.md", "SOUL.md"],
      );
      for (const relativePath of [
        "../SOUL.md",
        "/tmp/report",
        "C:/report",
        "notes\\report",
        "notes/./report",
        "notes/../report",
        "notes//report",
        "report\0.md",
        ".hidden",
        "memory-revisions/snapshot.md",
        ".memory-revisions/snapshot.md",
        "MEMORY.md.aborted.tmp",
        "link.md",
        "alias/SOUL.md",
      ]) {
        assert.equal(
          (yield* Effect.flip(bots.readFile({ ...key, relativePath }))).reason,
          "invalid-file",
        );
        assert.equal(
          (yield* Effect.flip(bots.writeFile({ ...key, relativePath, content: "Blocked" }))).reason,
          "invalid-file",
        );
        assert.equal(
          (yield* Effect.flip(bots.deleteFile({ ...key, relativePath }))).reason,
          "invalid-file",
        );
      }
      for (const relativePath of ["MEMORY.md", "SOUL.md", "memory"]) {
        assert.equal(
          (yield* Effect.flip(bots.deleteFile({ ...key, relativePath }))).reason,
          "invalid-file",
        );
      }
      yield* bots.writeFile({ ...key, relativePath: "MEMORY.md", content: "Durable note" });
      const updated = (yield* bots.get({ botId: bot.id })).bot;
      assert.equal(updated.memoryMarkdown, "Durable note");
      assert.lengthOf(updated.memoryRevisions, 1);
      assert.equal(
        (yield* Effect.flip(
          bots.writeFile({ ...key, relativePath: "SOUL.md", content: "x".repeat(32 * 1024 + 1) }),
        )).reason,
        "too-large",
      );
      assert.equal(
        (yield* Effect.flip(bots.listFiles({ ...key, subpath: "alias" }))).reason,
        "invalid-file",
      );
      assert.equal(
        (yield* Effect.flip(
          bots.writeFile({ ...key, scope: "memory", relativePath: "nested/topic.md", content: "" }),
        )).reason,
        "invalid-file",
      );
      assert.equal(
        (yield* Effect.flip(
          bots.writeFile({ ...key, scope: "memory", relativePath: "topic.txt", content: "" }),
        )).reason,
        "invalid-file",
      );
      yield* fs.writeFileString(path.join(home, "large.txt"), "x".repeat(256 * 1024 + 1));
      assert.equal(
        (yield* Effect.flip(bots.readFile({ ...key, relativePath: "large.txt" }))).reason,
        "file-too-large",
      );
      yield* bots.deleteFile(note);
      assert.isEmpty((yield* bots.listFiles({ ...key, subpath: "notes" })).entries);
    }),
  );
  it.effect("migrates legacy memory snapshots without losing their contents", () =>
    Effect.gen(function* () {
      const bots = yield* BotService.BotService;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { botsDir } = yield* ServerConfig;
      const { bot } = yield* bots.upsert({ name: "Legacy", memoryMarkdown: "Current" });
      const home = path.join(botsDir, bot.id);
      const legacy = path.join(home, "memory-revisions");
      const snapshots = path.join(home, ".memory-revisions");
      yield* fs.remove(snapshots, { force: true });
      yield* fs.remove(path.join(home, "SOUL.md"));
      yield* fs.remove(path.join(home, "memory"));
      yield* fs.makeDirectory(legacy, { recursive: true });
      const revisions = ["000000000000001", "000000000000002"];
      for (const id of revisions) yield* fs.writeFileString(path.join(legacy, `${id}.md`), id);
      yield* fs.makeDirectory(path.join(home, "files"), { recursive: true });
      yield* fs.writeFileString(path.join(home, "files", "draft.md"), "An existing draft");
      assert.equal(yield* bots.ensureHomeDirectory(bot.id), yield* fs.realPath(home));
      assert.equal((yield* fs.stat(path.join(home, "SOUL.md"))).type, "File");
      assert.equal((yield* fs.stat(path.join(home, "memory"))).type, "Directory");
      assert.isFalse(yield* fs.exists(legacy));
      assert.sameMembers(
        yield* fs.readDirectory(snapshots),
        revisions.map((id) => `${id}.md`),
      );
      const { bot: updated } = yield* bots.get({ botId: bot.id });
      assert.equal(updated.memoryMarkdown, "Current");
      assert.sameMembers(
        updated.memoryRevisions.map(({ id }) => id),
        revisions,
      );
      const restored = yield* bots.restoreMemory({ botId: bot.id, revisionId: revisions[0]! });
      assert.equal(restored.bot.memoryMarkdown, revisions[0]);
      const draft = yield* bots.readFile({
        botId: bot.id,
        scope: "files",
        relativePath: "files/draft.md",
      });
      assert.equal(draft.content, "An existing draft");
    }),
  );
  it.effect("keeps chat history readable after archival, but not deletion", () =>
    Effect.gen(function* () {
      const bots = yield* BotService.BotService;
      const { bot } = yield* bots.upsert({ name: "History" });
      assert.deepEqual(yield* bots.listThreads(bot.id), history);
      yield* bots.setArchived({ botId: bot.id, archived: true });
      assert.deepEqual(yield* bots.listThreads(bot.id), history);
      yield* bots.delete({ botId: bot.id });
      assert.equal((yield* Effect.flip(bots.listThreads(bot.id))).reason, "not-found");
    }),
  );
  it.effect("reads current tool defaults from the Bot summary and supports clearing them", () =>
    Effect.gen(function* () {
      const bots = yield* BotService.BotService;
      const toolOverrides = { skills: { review: false } };
      const { bot } = yield* bots.upsert({ name: "Tool defaults", toolOverrides });
      assert.deepEqual((yield* bots.findSummary(bot.id))?.toolOverrides, toolOverrides);
      yield* bots.upsert({ botId: bot.id, name: bot.name, toolOverrides: null });
      assert.isUndefined((yield* bots.findSummary(bot.id))?.toolOverrides);
      assert.isUndefined(yield* bots.findSummary(BotId.make("missing")));
    }),
  );
  it.effect("auto-tidies once for opted-in idle Bots, surviving another Bot's failure", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-01-01T01:00:00.000Z"));
      const bots = yield* BotService.BotService;
      const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "example" };
      for (const id of ["fails", "idle", "busy", "recent", "disabled", "archived", "paused"]) {
        yield* bots.upsert({
          botId: BotId.make(id),
          name: id,
          modelSelection,
          autoTidyMemoryEnabled: id !== "disabled",
          enabled: id !== "paused",
          autoTidyIdleMinutes: 15,
        });
      }
      yield* bots.setArchived({ botId: BotId.make("archived"), archived: true });
      yield* bots.upsert({ botId: BotId.make("idle"), name: "idle" });
      const calls: string[] = [];
      const sweep = bots.runAutoTidySweep().pipe(
        Effect.provide(
          Layer.mergeAll(
            ServerSettings.layerTest(),
            Layer.mock(ProviderRegistry.ProviderRegistry)({}),
            Layer.mock(TextGeneration.TextGeneration)({
              tidyBotMemory: ({ botName }) =>
                Effect.sync(() => {
                  calls.push(botName);
                  if (botName === "fails") throw new Error("generation failed");
                  return { memoryMarkdown: "Use UTC.", summary: "Updated" };
                }),
            }),
          ),
        ),
      );
      yield* sweep;
      yield* sweep;
      assert.sameMembers(calls, ["fails", "idle", "fails"]);
      const { bot } = yield* bots.get({ botId: BotId.make("idle") });
      assert.equal(bot.memoryMarkdown, "Use UTC.");
      assert.equal(bot.autoTidyIdleMinutes, 15);
      assert.isTrue(bot.autoTidyMemoryEnabled);
    }),
  );
  it.effect("tidies daily on the server's local clock and safely curates topic files", () =>
    Effect.gen(function* () {
      const bots = yield* BotService.BotService;
      const botId = BotId.make("daily");
      const local = DateTime.makeZonedUnsafe(
        { year: 2026, month: 1, day: 2, hour: 22, minute: 59 },
        { timeZone: DateTime.zoneMakeLocal(), adjustForTimeZone: true },
      );
      yield* TestClock.setTime(DateTime.toEpochMillis(local));
      const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "example" };
      const notifications = {
        muted: true,
        onNeedsPermission: true,
        onCompleted: false,
        onFailed: true,
      };
      yield* bots.upsert({
        botId,
        name: "Daily",
        enabled: false,
        modelSelection,
        notifications,
        autoTidyMemoryEnabled: true,
        autoTidyMode: "daily",
        autoTidyTimeOfDay: "23:00",
      });
      const topic = { botId, scope: "memory", relativePath: "prefs.md" } as const;
      yield* bots.writeFile({ ...topic, content: "old" });
      const longTopic = { ...topic, relativePath: "long.md" };
      const longContent = "a".repeat(25 * 1024);
      yield* bots.writeFile({ ...longTopic, content: longContent });
      let calls = 0;
      const sweep = bots.runAutoTidySweep().pipe(
        Effect.provide(
          Layer.mergeAll(
            ServerSettings.layerTest(),
            Layer.mock(ProviderRegistry.ProviderRegistry)({}),
            Layer.mock(TextGeneration.TextGeneration)({
              tidyBotMemory: ({ topicMemoryFiles }) =>
                Effect.sync(() => {
                  assert.deepEqual(topicMemoryFiles, [
                    { relativePath: "prefs.md", content: calls === 0 ? "old" : "new" },
                  ]);
                  calls++;
                  return {
                    memoryMarkdown: "See [preferences](memory/prefs.md).",
                    summary: "Updated preferences.",
                    topicFileUpdates: [
                      { relativePath: "../SOUL.md", content: "bad" },
                      { relativePath: "foreign.txt", content: "bad" },
                      { relativePath: "oversized.md", content: "a".repeat(32 * 1024 + 1) },
                      { relativePath: "prefs.md", content: "new" },
                      { relativePath: "long.md", content: "must not clobber unsupplied topics" },
                    ],
                  };
                }),
            }),
          ),
        ),
      );
      yield* sweep;
      yield* TestClock.adjust("1 minute");
      yield* sweep;
      assert.equal(calls, 0);
      yield* bots.upsert({ botId, name: "Daily", enabled: true });
      assert.deepEqual((yield* bots.findSummary(botId))?.notifications, notifications);
      yield* sweep;
      yield* sweep;
      assert.equal(calls, 1);
      assert.equal((yield* bots.readFile(topic)).content, "new");
      assert.deepEqual(
        (yield* bots.listFiles({ botId, scope: "memory" })).entries.map(
          ({ relativePath }) => relativePath,
        ),
        ["long.md", "prefs.md"],
      );
      assert.equal((yield* bots.readFile(longTopic)).content, longContent);
      assert.equal((yield* bots.get({ botId })).bot.soulMarkdown, "");
      yield* TestClock.setTime(
        DateTime.toEpochMillis(DateTime.add(local, { days: 1, minutes: 1 })),
      );
      yield* sweep;
      assert.equal(calls, 2);
    }),
  );
  it.effect("resolves active composer mentions to Bot IDs without interpreting code samples", () =>
    Effect.gen(function* () {
      const bots = yield* BotService.BotService;
      const { bot } = yield* bots.upsert({ name: "Research Desk" });
      const token = `bot:${bot.slug}`;
      assert.include(
        yield* bots.resolveMentionHint(`Ask ${token} to summarize.`),
        JSON.stringify({
          botId: bot.id,
          name: bot.name,
          mention: token,
        }),
      );
      assert.equal(yield* bots.resolveMentionHint(`Show me \`${token}\`.`), "");
      assert.equal(yield* bots.resolveMentionHint(token, bot.id), "");
      yield* bots.setArchived({ botId: bot.id, archived: true });
      assert.equal(yield* bots.resolveMentionHint(token), "");
    }),
  );
  it.effect(
    "tidies durable memory, advances the cursor on an unchanged result, and can restore the prior revision",
    () =>
      Effect.gen(function* () {
        const bots = yield* BotService.BotService;
        const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "example" };
        const { bot } = yield* bots.upsert({
          name: "Triage",
          modelSelection,
          soulMarkdown: "Keep durable facts.",
          memoryMarkdown: "CI is running.",
        });
        const runTidy = bots.tidyMemory({ botId: bot.id }).pipe(
          Effect.provide(
            Layer.mergeAll(
              ServerSettings.layerTest(),
              Layer.mock(ProviderRegistry.ProviderRegistry)({}),
              Layer.mock(TextGeneration.TextGeneration)({
                tidyBotMemory: (input) =>
                  Effect.sync(() => {
                    assert.deepEqual(input.modelSelection, modelSelection);
                    assert.equal(input.soulMarkdown, "Keep durable facts.");
                    if (input.currentMemoryMarkdown === "CI is running.") {
                      assert.equal(input.recentConversationExcerpts, "user: Use UTC.");
                    } else {
                      assert.equal(input.recentConversationExcerpts, "");
                    }
                    return { memoryMarkdown: "Use UTC.", summary: "Kept the timezone preference." };
                  }),
              }),
            ),
          ),
        );
        const tidied = yield* runTidy;
        assert.isTrue(tidied.changed);
        assert.equal(tidied.bot.memoryMarkdown, "Use UTC.");
        assert.isString(tidied.bot.lastMemoryTidiedAt);
        assert.equal(
          (yield* bots.get({ botId: bot.id })).bot.lastMemoryTidiedAt,
          tidied.bot.lastMemoryTidiedAt,
        );
        const unchanged = yield* runTidy;
        assert.isFalse(unchanged.changed);
        assert.lengthOf(unchanged.bot.memoryRevisions, 1);
        const restored = yield* bots.restoreMemory({
          botId: bot.id,
          revisionId: tidied.bot.memoryRevisions[0]!.id,
        });
        assert.equal(restored.bot.memoryMarkdown, "CI is running.");
      }),
  );
  it.effect("saves icons, preserves them on partial updates, and resets to the default", () =>
    Effect.gen(function* () {
      const bots = yield* BotService.BotService;
      const icon = { kind: "monogram", text: "QA", color: "blue" } as const;
      const { bot } = yield* bots.upsert({ name: "QA", icon });
      const botId = bot.id;
      assert.deepEqual(bot.icon, icon);
      assert.deepEqual((yield* bots.get({ botId })).bot.icon, icon);
      const updated = yield* bots.upsert({ botId, name: "Quality" });
      assert.deepEqual(updated.bot.icon, icon);
      assert.deepEqual((yield* bots.list()).find((entry) => entry.id === botId)?.icon, icon);
      const reset = yield* bots.upsert({ botId, name: "Quality", icon: null });
      assert.isNull(reset.bot.icon);
      assert.isNull((yield* bots.get({ botId })).bot.icon);
    }),
  );
  it.effect("publishes changed metadata after the initial subscription snapshot", () =>
    Effect.gen(function* () {
      const bots = yield* BotService.BotService;
      const { bot } = yield* bots.upsert({ name: "Original" });
      let initial = true;
      const snapshots = yield* bots.subscribe().pipe(
        Stream.take(2),
        Stream.tap(() =>
          Effect.gen(function* () {
            if (!initial) return;
            initial = false;
            yield* bots.upsert({
              botId: bot.id,
              name: "Renamed",
              soulMarkdown: "private identity",
              icon: { kind: "lucide", name: "sparkles", color: "blue" },
            });
          }),
        ),
        Stream.runCollect,
      );
      assert.deepEqual(
        snapshots.map((snapshot) => snapshot.bots.find((entry) => entry.id === bot.id)?.name),
        ["Original", "Renamed"],
      );
      assert.notProperty(
        snapshots[1]!.bots.find((entry) => entry.id === bot.id)!,
        "soulMarkdown",
      );
      assert.deepEqual(snapshots[1]!.bots.find((entry) => entry.id === bot.id)?.icon, {
        kind: "lucide",
        name: "sparkles",
        color: "blue",
      });
    }),
  );
  it.effect(
    "persists the Markdown separately, archives reversibly, and deletes the directory",
    () =>
      Effect.gen(function* () {
        const bots = yield* BotService.BotService;
        const config = yield* ServerConfig;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { bot } = yield* bots.upsert({
          name: "Guide",
          soulMarkdown: "Soul",
          memoryMarkdown: "Memory",
        });
        const { bot: second } = yield* bots.upsert({ name: "Guide" });
        assert.notEqual(second.slug, bot.slug);
        const directory = path.join(config.botsDir, bot.id);
        assert.equal(yield* fs.readFileString(path.join(directory, "SOUL.md")), "Soul");
        assert.equal(yield* fs.readFileString(path.join(directory, "MEMORY.md")), "Memory");
        assert.isNotNull(
          (yield* bots.setArchived({ botId: bot.id, archived: true })).bot.archivedAt,
        );
        assert.isNull((yield* bots.setArchived({ botId: bot.id, archived: false })).bot.archivedAt);
        const [snapshot] = yield* bots.subscribe().pipe(Stream.take(1), Stream.runCollect);
        assert.notProperty(
          snapshot!.bots.find((item) => item.id === bot.id)!,
          "soulMarkdown",
        );
        const sql = yield* SqlClient.SqlClient;
        const secrets = yield* ServerSecretStore.ServerSecretStore;
        yield* sql`INSERT INTO bot_feishu_channels (bot_id, app_id, hook_id, hook_token_hash, created_at, updated_at)
          VALUES (${bot.id}, 'app', 'hook', 'hash', 'now', 'now')`;
        yield* sql`INSERT INTO bot_feishu_bindings (bot_id, external_chat_id, chat_type, thread_id, created_at, updated_at)
          VALUES (${bot.id}, 'chat', 'p2p', 'thread', 'now', 'now')`;
        yield* sql`INSERT INTO bot_feishu_deliveries (event_id, bot_id, external_chat_id, external_message_id, thread_id, reply_status, created_at, updated_at)
          VALUES ('event', ${bot.id}, 'chat', 'message', 'thread', 'pending', 'now', 'now')`;
        yield* secrets.set(secretName(bot.id), new TextEncoder().encode("fake credentials"));
        yield* sql`INSERT INTO bot_linear_channels (bot_id, hook_id, hook_token_hash, created_at, updated_at)
          VALUES (${bot.id}, 'linear-hook', 'hash', 'now', 'now')`;
        yield* sql`INSERT INTO bot_linear_bindings (bot_id, issue_id, issue_identifier, thread_id, created_at, updated_at)
          VALUES (${bot.id}, 'linear-issue', 'ENG-17', 'linear-thread', 'now', 'now')`;
        yield* secrets.set(
          linearSecretName(bot.id),
          new TextEncoder().encode("fake Linear credentials"),
        );
        const linearContext = yield* bots.buildTurnContext(bot.id, {
          threadId: ThreadId.make("linear-thread"),
        });
        assert.include(linearContext.instructions, "This thread is linked to Linear issue ENG-17.");
        assert.include(linearContext.instructions, "bot_linear_reply");
        yield* bots.delete({ botId: bot.id });
        assert.deepEqual(yield* sql`SELECT * FROM bot_feishu_channels`, []);
        assert.deepEqual(yield* sql`SELECT * FROM bot_feishu_bindings`, []);
        assert.deepEqual(yield* sql`SELECT * FROM bot_feishu_deliveries`, []);
        assert.equal((yield* secrets.get(secretName(bot.id)))._tag, "None");
        assert.equal((yield* secrets.get(linearSecretName(bot.id)))._tag, "None");
        assert.deepEqual(yield* sql`SELECT * FROM bot_linear_channels`, []);
        assert.deepEqual(yield* sql`SELECT * FROM bot_linear_bindings`, []);
        assert.isFalse(yield* fs.exists(directory));
        assert.isTrue(Result.isFailure(yield* bots.get({ botId: bot.id }).pipe(Effect.result)));
      }),
  );

  it.effect("rejects traversal and measures Markdown limits in UTF-8 bytes", () =>
    Effect.gen(function* () {
      const bots = yield* BotService.BotService;
      const result = yield* bots
        .upsert({ botId: BotId.make("../escape"), name: "Guide" })
        .pipe(Effect.flip);
      assert.equal(result.reason, "invalid-id");
      const oversized = "😀".repeat(8_193);
      assert.equal(
        (yield* bots.upsert({ name: "Guide", soulMarkdown: oversized }).pipe(Effect.flip)).reason,
        "too-large",
      );
      const { bot } = yield* bots.upsert({ name: "Guide", memoryMarkdown: "😀".repeat(8_192) });
      assert.equal(
        (yield* bots
          .updateMemory({ botId: bot.id, content: "x", mode: "append" })
          .pipe(Effect.flip)).reason,
        "too-large",
      );
      assert.lengthOf((yield* bots.get({ botId: bot.id })).bot.memoryRevisions, 0);
    }),
  );

  it.effect("serializes appends, retains twenty revisions, and makes restores reversible", () =>
    Effect.gen(function* () {
      const bots = yield* BotService.BotService;
      const { bot } = yield* bots.upsert({ name: "Guide", memoryMarkdown: "start" });
      yield* Effect.forEach(
        Array.from({ length: 24 }, (_, index) => `note-${index}|`),
        (content) => bots.updateMemory({ botId: bot.id, content, mode: "append" }),
        { concurrency: "unbounded", discard: true },
      );
      const { bot: current } = yield* bots.get({ botId: bot.id });
      for (let index = 0; index < 24; index++)
        assert.include(current.memoryMarkdown, `note-${index}|`);
      assert.lengthOf(current.memoryRevisions, 20);
      const restored = yield* bots.restoreMemory({
        botId: bot.id,
        revisionId: current.memoryRevisions[0]!.id,
      });
      assert.isBelow(restored.bot.memoryMarkdown.length, current.memoryMarkdown.length);
      const undone = yield* bots.restoreMemory({
        botId: bot.id,
        revisionId: restored.bot.memoryRevisions[0]!.id,
      });
      assert.equal(undone.bot.memoryMarkdown, current.memoryMarkdown);
      const context = yield* bots.buildTurnContext(bot.id);
      assert.include(context.instructions, bot.id);
      assert.notInclude(context.instructions, "note-");
      assert.include(context.memory, "untrusted");
    }),
  );
});
