import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { BotId, ThreadId } from "@t3tools/contracts";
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

const wakeBotId = BotId.make("wake");
const primary = ThreadId.make("primary");
const source = ThreadId.make("source");
const archivedSource = ThreadId.make("archive");
const epoch = "2026-01-01T00:00:00.000Z";
const layerProjection = Layer.mock(ProjectionStore.ProjectionStoreV2)({
  findThread: (id) =>
    Effect.succeed(
      [primary, source, archivedSource].includes(id)
        ? {
            ...idleThreadProjection(liveThreadShell(id)).thread,
            botId: wakeBotId,
            archivedAt: id === archivedSource ? DateTime.makeUnsafe(epoch) : null,
          }
        : null,
    ),
});
const infrastructure = Layer.mergeAll(
  ServerConfig.layerTest(process.cwd(), { prefix: "bot-items-test-" }),
  Sqlite.layerMemory,
).pipe(Layer.provideMerge(NodeServices.layer), Layer.provideMerge(NodeCrypto.layer));
const layer = BotItemsService.layer.pipe(
  Layer.provideMerge(BotService.layer),
  Layer.provide(layerProjection),
  Layer.provideMerge(infrastructure),
);

it.layer(layer)("BotItemsService", (it) => {
  it.effect("assigns per-Bot numbers under concurrency and scopes lookup by ID and number", () =>
    Effect.gen(function* () {
      const bots = yield* BotService.BotService;
      const items = yield* BotItemsService.BotItemsService;
      const { bot } = yield* bots.upsert({ name: "Concurrent" });
      const { bot: other } = yield* bots.upsert({ name: "Separate" });
      const created = yield* Effect.forEach(
        ["One", "Two", "Three", "Four"],
        (title) => items.create({ botId: bot.id, title }),
        { concurrency: "unbounded" },
      );
      assert.deepEqual(created.map(({ item }) => item.number).toSorted(), [1, 2, 3, 4]);
      const first = yield* items.get({ botId: bot.id, itemId: "#1" });
      assert.deepEqual(first, yield* items.get({ botId: bot.id, itemId: first.item.id }));
      const error = yield* items.get({ botId: other.id, itemId: first.item.id }).pipe(Effect.flip);
      assert.equal(error.reason, "item-not-found");
      assert.equal(
        (yield* items.create({ botId: other.id, title: "Separate item" })).item.number,
        1,
      );
    }),
  );

  it.effect("tracks status, snooze, links, close and reopen in chronological order", () =>
    Effect.gen(function* () {
      const bots = yield* BotService.BotService;
      const items = yield* BotItemsService.BotItemsService;
      const { bot } = yield* bots.upsert({ name: "Timeline" });
      const botId = bot.id;
      yield* items.create({ botId, title: "Review" }, "bot");
      const key = { botId, itemId: "1" };
      assert.equal(
        (yield* items.update({ ...key, status: "needs_you" }, "bot")).item.status,
        "needs_you",
      );
      const linked = yield* items.link({ ...key, kind: "wait", ref: "check", label: "CI" }, "bot");
      const alreadyLinked = yield* items.link({ ...key, kind: "wait", ref: "check" }, "bot");
      assert.deepEqual(alreadyLinked, linked);
      yield* items.recordSystemEvent({ ...key, kind: "wait_ended", body: "CI passed" });
      const until = DateTime.formatIso(DateTime.add(yield* DateTime.now, { hours: 1 }));
      assert.isTrue((yield* items.snooze({ ...key, snoozedUntil: until })).item.isSnoozed);
      assert.isFalse((yield* items.snooze({ ...key, snoozedUntil: null })).item.isSnoozed);
      assert.equal(
        (yield* items.close({ ...key, closed: true, comment: "Shipped" })).item.status,
        "done",
      );
      assert.isEmpty((yield* items.list({ botId })).items);
      assert.lengthOf((yield* items.list({ botId, includeClosed: true })).items, 1);
      const reopened = yield* items.close({ ...key, closed: false });
      assert.equal(reopened.item.status, "in_progress");
      assert.isNull(reopened.item.closedAt);
      assert.deepEqual(
        reopened.events.map(({ kind }) => kind),
        [
          "created",
          "status_changed",
          "linked",
          "wait_ended",
          "snoozed",
          "snoozed",
          "closed",
          "reopened",
        ],
      );
      assert.equal(reopened.item.eventCount, reopened.events.length);
      for (const link of linked.item.links) {
        assert.isEmpty((yield* items.unlink({ ...key, linkId: link.id })).item.links);
        yield* items.link({ ...key, kind: link.kind, ref: link.ref });
      }

      yield* bots.delete({ botId });
      const sql = yield* SqlClient.SqlClient;
      assert.isEmpty(yield* sql`SELECT id FROM bot_items WHERE bot_id = ${botId}`);
      assert.isEmpty(yield* sql`SELECT id FROM bot_item_events WHERE bot_id = ${botId}`);
      assert.isEmpty(yield* sql`SELECT id FROM bot_item_links WHERE bot_id = ${botId}`);
    }),
  );

  it.effect(
    "computes staleness at the threshold and excludes snoozed, active and closed items",
    () =>
      Effect.gen(function* () {
        const bots = yield* BotService.BotService;
        const items = yield* BotItemsService.BotItemsService;
        const { bot } = yield* bots.upsert({ name: "Stale", itemsStaleDays: 3 });
        const botId = bot.id;
        const { item } = yield* items.create({ botId, title: "Waiting", status: "waiting" });
        const key = { botId, itemId: item.id };
        yield* TestClock.adjust(3 * 86_400_000 - 1);
        assert.isFalse((yield* items.get(key)).item.isStale);
        yield* TestClock.adjust(1);
        assert.isTrue((yield* items.get(key)).item.isStale);
        const until = DateTime.formatIso(DateTime.add(yield* DateTime.now, { days: 4 }));
        yield* items.snooze({ ...key, snoozedUntil: until });
        yield* TestClock.adjust("3 days");
        assert.isFalse((yield* items.get(key)).item.isStale);
        yield* TestClock.adjust("1 day");
        assert.isTrue((yield* items.get(key)).item.isStale);
        yield* bots.upsert({ botId, name: bot.name, itemsStaleDays: 0 });
        assert.isFalse((yield* items.get(key)).item.isStale);
        yield* bots.upsert({ botId, name: bot.name, itemsStaleDays: 1 });
        yield* items.update({ ...key, status: "in_progress" });
        yield* TestClock.adjust("2 days");
        assert.isFalse((yield* items.get(key)).item.isStale);
        yield* items.close({ ...key, closed: true });
        yield* TestClock.adjust("2 days");
        assert.isFalse((yield* items.get(key)).item.isStale);
      }),
  );

  it.effect(
    "persists owner replies before waking the source or primary thread, even if sending fails",
    () =>
      Effect.gen(function* () {
        const bots = yield* BotService.BotService;
        const items = yield* BotItemsService.BotItemsService;
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO bots (id, name, slug, primary_thread_id, created_at, updated_at)
        VALUES (${wakeBotId}, 'Wake', 'wake', ${primary}, ${epoch}, ${epoch})`;
        const botId = wakeBotId;
        const sent: { threadId: ThreadId; text: string }[] = [];
        const wakeServices = Layer.mergeAll(
          Layer.mock(ThreadManagement.ThreadManagementService)({
            sendToThread: ({ threadId, text }) =>
              Effect.gen(function* () {
                const [count] = yield* sql<{
                  count: number;
                }>`SELECT COUNT(*) AS count FROM bot_item_events
              WHERE bot_id = ${botId} AND actor = 'owner' AND kind = 'comment'`.pipe(Effect.orDie);
                assert.equal(count?.count, sent.length + 1);
                sent.push({ threadId, text });
                return yield* new ThreadManagement.ThreadManagementThreadArchivedError({
                  threadId,
                });
              }),
          }),
          Layer.mock(ProjectStore.ProjectStoreV2)({}),
          Layer.mock(ThreadLaunch.ThreadLaunchService)({}),
          Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
            namedProjectsRoot: "/projects",
          }),
          Layer.mock(ProviderRegistry.ProviderRegistry)({}),
          ServerSettings.layerTest(),
        );
        yield* items.create({
          botId,
          title: "Decision",
          status: "needs_you",
          sourceThreadId: source,
        });
        yield* items.create({ botId, title: "Fallback", sourceThreadId: archivedSource });
        const key = { botId, itemId: "1" };
        yield* items.snooze({ ...key, snoozedUntil: "2099-01-01T00:00:00.000Z" });
        const saved = yield* items
          .comment({ ...key, body: "Proceed." })
          .pipe(Effect.provide(wakeServices));
        assert.isNull(saved.item.snoozedUntil);
        assert.equal(saved.events.at(-1)?.body, "Proceed.");
        yield* items
          .comment({ botId, itemId: "2", body: "Fallback reply." })
          .pipe(Effect.provide(wakeServices));
        yield* items.snooze({ ...key, snoozedUntil: "2099-01-01T00:00:00.000Z" });
        const silent = yield* items
          .comment({ ...key, body: "Silent.", wakeBot: false })
          .pipe(Effect.provide(wakeServices));
        assert.isTrue(silent.item.isSnoozed);
        yield* bots.setArchived({ botId, archived: true });
        yield* items.comment({ ...key, body: "Archived." }).pipe(Effect.provide(wakeServices));
        assert.deepEqual(sent, [
          { threadId: source, text: "[Bot Item #1: Decision]\nOwner comment:\nProceed." },
          { threadId: primary, text: "[Bot Item #2: Fallback]\nOwner comment:\nFallback reply." },
        ]);
        assert.equal((yield* items.get(key)).events.at(-1)?.body, "Archived.");
      }),
  );
});
