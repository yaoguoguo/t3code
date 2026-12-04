import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  BotCreateThreadInput,
  BotListWorkersResult,
  BotSummary,
  BotSubscribeEvent,
  BotTidyMemoryInput,
  BotUpsertInput,
} from "./bot.ts";
import { ScheduledTask, ScheduledTaskUpsertInput } from "./scheduledTask.ts";
import { OrchestrationV2AppThreadJson, OrchestrationV2ThreadShell } from "./orchestrationV2.ts";
import * as DateTime from "effect/DateTime";

const decodeThread = Schema.decodeUnknownSync(OrchestrationV2AppThreadJson);
const decodeShell = Schema.decodeUnknownSync(OrchestrationV2ThreadShell);
const decodeSnapshot = Schema.decodeUnknownSync(BotSubscribeEvent);
const decodeCreateThread = Schema.decodeSync(BotCreateThreadInput);
const decodeTidyMemory = Schema.decodeSync(BotTidyMemoryInput);
const decodeWorkers = Schema.decodeSync(BotListWorkersResult);
const decodeTaskUpsert = Schema.decodeUnknownSync(ScheduledTaskUpsertInput);
const decodeTask = Schema.decodeUnknownSync(ScheduledTask);

describe("Bot contracts", () => {
  it("round-trips custom icons and accepts legacy, reset, and future icons", () => {
    const decode = Schema.decodeUnknownSync(BotUpsertInput);
    const encode = Schema.encodeSync(BotUpsertInput);
    expect(decode({ name: "Bot" })).not.toHaveProperty("icon");
    expect(decode({ name: "Bot", icon: null }).icon).toBeNull();
    for (const icon of [
      { kind: "emoji", emoji: "🤖" },
      { kind: "lucide", name: "sparkles", color: "blue" },
      { kind: "monogram", text: "QA", color: "green" },
    ]) {
      expect(encode(decode({ name: "Bot", icon }))).toEqual({ name: "Bot", icon });
    }
  });
  it("validates optional auto-tidy settings", () => {
    const decode = Schema.decodeUnknownSync(BotUpsertInput);
    expect(decode({ name: "Bot" })).not.toHaveProperty("autoTidyMemoryEnabled");
    expect(
      decode({ name: "Bot", autoTidyMemoryEnabled: true, autoTidyIdleMinutes: 5 }),
    ).toMatchObject({ autoTidyMemoryEnabled: true, autoTidyIdleMinutes: 5 });
    expect(() => decode({ name: "Bot", autoTidyIdleMinutes: 4 })).toThrow();
    expect(() => decode({ name: "Bot", autoTidyIdleMinutes: 1441 })).toThrow();
  });
  it("keeps Bot schedule fields optional and decodes the new Bot RPC payloads", () => {
    const input = {
      title: "Check",
      prompt: "Inspect",
      enabled: false,
      schedule: { type: "interval", everyMs: 60_000 },
      projectId: "project",
      workspaceStrategy: { type: "root" },
      modelSelection: { instanceId: "codex", model: "example" },
      runtimeMode: "approval-required",
      interactionMode: "default",
    };
    expect(decodeTaskUpsert(input)).not.toHaveProperty("readOnly");
    expect(decodeTaskUpsert({ ...input, botId: "bot", readOnly: true })).toMatchObject({
      botId: "bot",
      readOnly: true,
    });
    const stored = {
      ...input,
      id: "schedule",
      threadId: null,
      createdBy: "user",
      creationSource: "web",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      nextRunAt: null,
      lastRunAt: null,
      lastRunStatus: "never",
      lastRunError: null,
      runCount: 0,
    };
    expect(decodeTask(stored)).not.toHaveProperty("botId");
    expect(decodeTask({ ...stored, botId: "bot", readOnly: true })).toMatchObject({
      botId: "bot",
      readOnly: true,
    });
    expect(decodeCreateThread({ botId: "bot", projectId: null })).toEqual({
      botId: "bot",
      projectId: null,
    });
    expect(decodeTidyMemory({ botId: "bot" })).toEqual({ botId: "bot" });
    expect(decodeWorkers({ workers: [] })).toEqual({ workers: [] });
  });
  it("reads pre-Bot stored threads and shell snapshots without a botId", () => {
    const timestamp = "2026-01-01T00:00:00.000Z";
    const thread = {
      createdBy: "user",
      creationSource: "web",
      id: "old-thread",
      projectId: "project",
      title: "Existing thread",
      providerInstanceId: "codex",
      modelSelection: { instanceId: "codex", model: "example" },
      runtimeMode: "approval-required",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      activeProviderThreadId: null,
      lineage: { rootThreadId: "old-thread", parentThreadId: null, relationshipToParent: null },
      forkedFrom: null,
      createdAt: timestamp,
      updatedAt: timestamp,
      archivedAt: null,
      deletedAt: null,
    };
    expect(decodeThread(thread)).not.toHaveProperty("botId");
    expect(decodeThread({ ...thread, botId: "bot-1" }).botId).toBe("bot-1");
    expect(decodeThread({ ...thread, readOnly: true }).readOnly).toBe(true);
    expect(
      decodeShell({
        ...thread,
        createdAt: DateTime.makeUnsafe(timestamp),
        updatedAt: DateTime.makeUnsafe(timestamp),
        latestRunId: null,
        activeRunId: null,
        status: "idle",
        pendingRuntimeRequest: null,
        latestVisibleMessage: null,
        latestUserMessageAt: null,
        hasActionableProposedPlan: false,
        itemCount: 0,
        visibleItemCount: 0,
        settledAt: null,
        settledOverride: null,
      }),
    ).not.toHaveProperty("botId");
  });

  it("does not carry Markdown bodies in subscription snapshots", () => {
    const bot = {
      id: "bot-1",
      name: "Assistant",
      slug: "assistant",
      defaultProjectId: null,
      modelSelection: null,
      runtimeMode: null,
      interactionMode: null,
      primaryThreadId: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      archivedAt: null,
    };
    const snapshot = decodeSnapshot({
      type: "snapshot",
      bots: [{ ...bot, soulMarkdown: "identity", memoryMarkdown: "reference" }],
    });
    expect(snapshot.bots).toEqual([bot]);
    const homePath = "/state/bots/bot-1/files";
    expect(decodeSnapshot({ type: "snapshot", bots: [{ ...bot, homePath }] }).bots).toEqual([
      { ...bot, homePath },
    ]);
    const decode = Schema.decodeUnknownSync(BotSummary);
    expect(decode({ ...bot, icon: { kind: "future-icon" } }).icon).toBeNull();
    expect(decode({ ...bot, icon: null }).icon).toBeNull();
  });
});
