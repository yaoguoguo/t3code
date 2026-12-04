import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { BotError, BotId, ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { ServerConfig } from "../config.ts";
import { idleThreadProjection, liveThreadShell } from "../mcp/McpToolAccess.testkit.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as BotItemsService from "./BotItemsService.ts";
import * as BotService from "./BotService.ts";
import * as BotWaitPullRequestProbe from "./BotWaitPullRequestProbe.ts";
import * as BotWaitsService from "./BotWaitsService.ts";

const botId = BotId.make("waits");
const threadId = ThreadId.make("origin");
const primary = ThreadId.make("primary");
const timestamp = "2026-01-01T00:00:00.000Z";
const base = BotWaitPullRequestProbe.Snapshot.make({
  state: "open",
  checksState: "pending",
  headSha: "first",
  mergeable: true,
  commentCount: 2,
  reviewCount: 1,
});
const timerInput = {
  kind: "timer",
  botId,
  threadId,
  prompt: "Follow up.",
  label: "Reminder",
  item: "#1",
  delayMinutes: 1,
} as const;
const prInput = {
  kind: "pull_request",
  botId,
  threadId,
  prompt: "Inspect the PR.",
  label: "CI",
  item: "#1",
  prUrl: "acme/app#42",
  deadlineMinutes: 5,
} as const;
const projection = Layer.mock(ProjectionStore.ProjectionStoreV2)({
  findThread: (id) =>
    Effect.succeed(
      id === threadId || id === primary
        ? {
            ...idleThreadProjection(liveThreadShell(id)).thread,
            botId,
            archivedAt: id === threadId ? DateTime.makeUnsafe(timestamp) : null,
          }
        : null,
    ),
});
const layer = BotWaitsService.layer.pipe(
  Layer.provideMerge(BotItemsService.layer),
  Layer.provideMerge(BotService.layer),
  Layer.provide(projection),
  Layer.provideMerge(
    Layer.mergeAll(
      Sqlite.layerMemory,
      ServerConfig.layerTest(process.cwd(), { prefix: "bot-waits-test-" }),
      Layer.mock(ProjectStore.ProjectStoreV2)({}),
      Layer.mock(ThreadLaunch.ThreadLaunchService)({}),
      Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({ namedProjectsRoot: "/projects" }),
      Layer.mock(ProviderRegistry.ProviderRegistry)({}),
      ServerSettings.layerTest(),
    ),
  ),
  Layer.provide(Layer.merge(NodeCrypto.layer, NodeServices.layer)),
);

const fixture = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const items = yield* BotItemsService.BotItemsService;
  const waits = yield* BotWaitsService.BotWaitsService;
  yield* sql`INSERT INTO bots (id, name, slug, primary_thread_id, created_at, updated_at)
    VALUES (${botId}, 'Waits', 'waits', ${primary}, ${timestamp}, ${timestamp})`;
  yield* items.create({ botId, title: "Review", status: "in_progress" });
  const sent: { threadId: ThreadId; text: string }[] = [];
  const notifications: { threadId: ThreadId; text: string }[] = [];
  const transport = Layer.mock(ThreadManagement.ThreadManagementService)({
    sendToThread: ({ threadId, text }) =>
      Effect.sync(() => {
        sent.push({ threadId, text });
      }).pipe(
        Effect.andThen(
          Effect.fail(new ThreadManagement.ThreadManagementThreadArchivedError({ threadId })),
        ),
      ),
    postBotNotification: ({ threadId, text }) =>
      Effect.sync(() => {
        notifications.push({ threadId, text });
      }),
  });
  return {
    waits,
    items,
    sent,
    notifications,
    poll: waits.pollDueWaits().pipe(Effect.provide(transport)),
  };
});

const probeLayer = (probe: BotWaitPullRequestProbe.BotWaitPullRequestProbe["Service"]["probe"]) =>
  layer.pipe(
    Layer.provide(Layer.succeed(BotWaitPullRequestProbe.BotWaitPullRequestProbe, { probe })),
  );
const localLayer = probeLayer(() => Effect.succeed(base));

it.effect("holds a due timer while the Bot is paused and fires it after resume", () =>
  Effect.gen(function* () {
    const { waits, sent, poll } = yield* fixture;
    const sql = yield* SqlClient.SqlClient;
    yield* waits.create(timerInput);
    yield* sql`UPDATE bots SET enabled = 0 WHERE id = ${botId}`;
    yield* TestClock.adjust("1 minute");
    yield* poll;
    assert.isEmpty(sent);
    assert.equal((yield* waits.list({ botId })).waits[0]?.status, "waiting");
    yield* sql`UPDATE bots SET enabled = 1 WHERE id = ${botId}`;
    yield* poll;
    assert.lengthOf(sent, 1);
  }).pipe(Effect.provide(localLayer)),
);

it.effect("fires a linked timer once and uses the live primary when its thread is archived", () =>
  Effect.gen(function* () {
    const { waits, items, sent, poll } = yield* fixture;
    const wait = yield* waits.create(timerInput);
    const key = { botId, itemId: "#1" };
    const linked = yield* items.get(key);
    assert.equal(linked.item.status, "waiting");
    assert.equal(linked.item.links[0]?.ref, wait.id);
    yield* poll;
    assert.isEmpty(sent);
    yield* TestClock.adjust("1 minute");
    yield* Effect.all([poll, poll], { concurrency: 2 });
    assert.deepEqual(sent, [{ threadId: primary, text: "[Bot Wait fired: Reminder]\nFollow up." }]);
    assert.isEmpty((yield* waits.list({ botId })).waits);
    const [ended] = (yield* waits.list({ botId, includeEnded: true })).waits;
    assert.equal(ended?.status, "fired");
    assert.equal(ended?.outcomeSummary, "Timer reached");
    assert.lengthOf(
      (yield* items.get(key)).events.filter(({ kind }) => kind === "wait_ended"),
      1,
    );
  }).pipe(Effect.provide(localLayer)),
);

const changes = [
  [{ checksState: "passed" }, "Checks passed"],
  [{ checksState: "failed" }, "Checks failed"],
  [{ state: "merged" }, "Pull request merged"],
  [{ state: "closed" }, "Pull request closed"],
  [{ mergeable: false }, "Merge conflict appeared"],
  [{ reviewCount: 2 }, "New pull request review"],
  [{ commentCount: 3 }, "New pull request comment"],
] as const;

it.effect.each(changes)("wakes the Bot for PR transition %j", ([change, reason]) => {
  let current = base;
  return Effect.gen(function* () {
    const { waits, items, sent, poll } = yield* fixture;
    const wait = yield* waits.create(prInput);
    assert.equal(wait.prUrl, "https://github.com/acme/app/pull/42");
    yield* poll;
    assert.isEmpty(sent);
    current = { ...base, ...change };
    yield* poll;
    assert.equal(sent[0]?.text, `[Bot PR Wait fired: CI — ${reason}]\nInspect the PR.`);
    const [ended] = (yield* waits.list({ botId, includeEnded: true })).waits;
    assert.equal(ended?.outcomeSummary, reason);
    const { events } = yield* items.get({ botId, itemId: "#1" });
    assert.equal(events.at(-1)?.kind, "wait_ended");
  }).pipe(Effect.provide(probeLayer(() => Effect.sync(() => current))));
});

it.effect("reports an expired PR wait without starting a turn", () =>
  Effect.gen(function* () {
    const { waits, items, sent, notifications, poll } = yield* fixture;
    yield* waits.create(prInput);
    yield* TestClock.adjust("5 minutes");
    yield* poll;
    assert.isEmpty(sent);
    assert.deepEqual(notifications, [
      {
        threadId: primary,
        text: "[Bot PR Wait expired: CI]\nWait expired before any change",
      },
    ]);
    const [ended] = (yield* waits.list({ botId, includeEnded: true })).waits;
    assert.equal(ended?.status, "expired");
    const { events } = yield* items.get({ botId, itemId: "#1" });
    assert.equal(events.at(-1)?.kind, "wait_ended");
  }).pipe(Effect.provide(localLayer)),
);

it.effect("cancels a wait and records it on the linked item instead of waking", () =>
  Effect.gen(function* () {
    const { waits, items, sent, poll } = yield* fixture;
    const { id } = yield* waits.create(timerInput);
    const input = { botId, waitId: id };
    assert.equal((yield* waits.cancel(input)).wait.status, "cancelled");
    assert.equal((yield* waits.cancel(input).pipe(Effect.flip)).reason, "wait-ended");
    yield* TestClock.adjust("1 minute");
    yield* poll;
    assert.isEmpty(sent);
    const { events } = yield* items.get({ botId, itemId: "#1" });
    assert.equal(events.at(-1)?.body, "Wait cancelled: Reminder");
    assert.lengthOf(
      events.filter(({ kind }) => kind === "wait_ended"),
      1,
    );
  }).pipe(Effect.provide(localLayer)),
);

it.effect("leaves a wait active if saving its item outcome fails", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { waits } = yield* fixture;
    const { id } = yield* waits.create(timerInput);
    yield* sql`CREATE TRIGGER refuse_wait_ended BEFORE INSERT ON bot_item_events
      WHEN NEW.kind = 'wait_ended' BEGIN SELECT RAISE(ABORT, 'test event failure'); END`;
    const failed = yield* waits.cancel({ botId, waitId: id }).pipe(Effect.flip);
    assert.equal(failed.reason, "storage");
    assert.equal((yield* waits.list({ botId })).waits[0]?.id, id);
  }).pipe(Effect.provide(localLayer)),
);

it.effect("does not start a turn after the Bot has been archived", () =>
  Effect.gen(function* () {
    const { waits, sent, poll } = yield* fixture;
    const bots = yield* BotService.BotService;
    yield* waits.create(timerInput);
    yield* bots.setArchived({ botId, archived: true });
    const error = yield* waits.create(timerInput).pipe(Effect.flip);
    assert.equal(error.reason, "archived");
    yield* TestClock.adjust("1 minute");
    yield* poll;
    assert.isEmpty(sent);
    assert.equal((yield* waits.list({ botId, includeEnded: true })).waits[0]?.status, "fired");
  }).pipe(Effect.provide(localLayer)),
);

it.effect("refuses a PR wait when its baseline cannot be read", () =>
  Effect.gen(function* () {
    const { waits, items } = yield* fixture;
    assert.equal((yield* waits.create(prInput).pipe(Effect.flip)).reason, "pr-unavailable");
    assert.isEmpty((yield* waits.list({ botId, includeEnded: true })).waits);
    const { item } = yield* items.get({ botId, itemId: "#1" });
    assert.equal(item.status, "in_progress");
    assert.isEmpty(item.links);
  }).pipe(
    Effect.provide(probeLayer(() => Effect.fail(new BotError({ reason: "pr-unavailable" })))),
  ),
);
