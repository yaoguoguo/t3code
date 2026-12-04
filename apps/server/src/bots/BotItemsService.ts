import {
  BotError,
  CommandId,
  MessageId,
  type BotId,
  type BotCloseTrackedItemInput,
  type BotCommentTrackedItemInput,
  type BotCreateTrackedItemInput,
  type BotGetTrackedItemInput,
  type BotLinkTrackedItemInput,
  type BotListTrackedItemsInput,
  type BotListTrackedItemsResult,
  type BotSnoozeTrackedItemInput,
  type BotTrackedItemDetail,
  type BotTrackedItemEvent,
  type BotTrackedItemLink,
  type BotTrackedItemSummary,
  type BotUnlinkTrackedItemInput,
  type BotUpdateTrackedItemInput,
} from "@t3tools/contracts";
import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as BotService from "./BotService.ts";

type ItemKey = typeof BotGetTrackedItemInput.Type;
type Actor = Exclude<BotTrackedItemEvent["actor"], "system">;
type Event = Pick<BotTrackedItemEvent, "actor" | "kind"> & {
  readonly body?: string;
  readonly metadata?: Readonly<Record<string, string | null>>;
};
type ItemRow = Omit<BotTrackedItemSummary, "isSnoozed" | "isStale" | "links">;
type ItemChange = Partial<Pick<ItemRow, "title" | "body" | "status" | "snoozedUntil" | "closedAt">>;
type ItemEffect<A = BotTrackedItemDetail> = Effect.Effect<A, BotError>;
type Mutation<Input> = (input: Input, actor?: Actor) => ItemEffect;
const fromStorage = Effect.mapError((cause: unknown) => new BotError({ reason: "storage", cause }));
const encodeMetadata = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.NullOr(Schema.String))),
);

export class BotItemsService extends Context.Service<
  BotItemsService,
  {
    readonly list: (
      input: typeof BotListTrackedItemsInput.Type,
    ) => ItemEffect<typeof BotListTrackedItemsResult.Type>;
    readonly get: (input: ItemKey) => ItemEffect;
    readonly create: Mutation<typeof BotCreateTrackedItemInput.Type>;
    readonly update: Mutation<typeof BotUpdateTrackedItemInput.Type>;
    readonly comment: (
      input: typeof BotCommentTrackedItemInput.Type,
    ) => Effect.Effect<
      BotTrackedItemDetail,
      BotError,
      BotService.LaunchServices | ThreadManagement.ThreadManagementService
    >;
    readonly commentAsBot: (
      input: Omit<typeof BotCommentTrackedItemInput.Type, "wakeBot">,
    ) => ItemEffect;
    readonly snooze: Mutation<typeof BotSnoozeTrackedItemInput.Type>;
    readonly close: Mutation<typeof BotCloseTrackedItemInput.Type>;
    readonly link: Mutation<typeof BotLinkTrackedItemInput.Type>;
    readonly linkWait: (
      input: ItemKey & { readonly waitId: string; readonly label: string },
      persistWait: ItemEffect<void>,
    ) => ItemEffect<void>;
    readonly unlink: Mutation<typeof BotUnlinkTrackedItemInput.Type>;
    readonly recordSystemEvent: (
      input: ItemKey & Omit<Event, "actor">,
      beforeRecord?: ItemEffect<void>,
    ) => ItemEffect;
  }
>()("t3/bots/BotItemsService") {}

const summarize = (
  item: ItemRow,
  links: readonly BotTrackedItemLink[],
  nowMs: number,
  staleDays: number,
): BotTrackedItemSummary => {
  const isSnoozed = item.snoozedUntil !== null && Date.parse(item.snoozedUntil) > nowMs;
  return {
    ...item,
    links,
    isSnoozed,
    isStale:
      staleDays > 0 &&
      item.closedAt === null &&
      !isSnoozed &&
      item.status !== "in_progress" &&
      nowMs - Date.parse(item.lastActivityAt) >= staleDays * 86_400_000,
  };
};

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const bots = yield* BotService.BotService;
  const projection = yield* ProjectionStore.ProjectionStoreV2;
  const lock = yield* KeyedLock.make<BotId>();

  const transaction = <A>(botId: BotId, effect: ItemEffect<A>) =>
    lock.withLock(
      botId,
      sql.withTransaction(effect).pipe(
        Effect.catchTags({
          SqlError: (cause) => Effect.fail(new BotError({ reason: "storage", cause })),
        }),
      ),
    );

  const requireBot = Effect.fn("BotItemsService.requireBot")(function* (botId: BotId) {
    return (yield* bots.findSummary(botId)) ?? (yield* new BotError({ reason: "not-found" }));
  });
  const columns = sql`i.id, i.bot_id AS "botId", i.number, i.title, i.body, i.status,
    i.source_thread_id AS "sourceThreadId", i.snoozed_until AS "snoozedUntil", i.closed_at AS "closedAt",
    i.last_activity_at AS "lastActivityAt", i.created_at AS "createdAt", i.updated_at AS "updatedAt",
    (SELECT COUNT(*) FROM bot_item_events e WHERE e.item_id = i.id) AS "eventCount"`;
  const linkColumns = sql`id, kind, ref, label, created_at AS "createdAt"`;

  const findItem = Effect.fn("BotItemsService.findItem")(function* ({ botId, itemId }: ItemKey) {
    const number = /^#?[1-9]\d*$/u.test(itemId) ? Number(itemId.replace(/^#/u, "")) : NaN;
    const [item] = yield* sql<ItemRow>`SELECT ${columns} FROM bot_items i
      WHERE i.bot_id = ${botId} AND (i.id = ${itemId} OR i.number = ${Number.isSafeInteger(number) ? number : null})`.pipe(
      fromStorage,
    );
    return item ?? (yield* new BotError({ reason: "item-not-found" }));
  });

  const detail = Effect.fn("BotItemsService.detail")(function* (
    item: ItemRow,
    staleDays: number,
    now: DateTime.Utc,
  ) {
    const links = yield* sql<BotTrackedItemLink>`SELECT ${linkColumns}
      FROM bot_item_links WHERE item_id = ${item.id} ORDER BY created_at, rowid`.pipe(fromStorage);
    const events =
      yield* sql<BotTrackedItemEvent>`SELECT id, item_id AS "itemId", actor, kind, body, created_at AS "createdAt"
      FROM bot_item_events WHERE item_id = ${item.id} ORDER BY created_at, rowid`.pipe(fromStorage);
    return { item: summarize(item, links, DateTime.toEpochMillis(now), staleDays), events };
  });

  const addEvent = Effect.fn("BotItemsService.addEvent")(function* (
    item: Pick<ItemRow, "id" | "botId">,
    timestamp: string,
    event: Event,
  ) {
    const id = yield* randomUuidV4;
    const metadata =
      event.metadata === undefined ? null : yield* encodeMetadata(event.metadata).pipe(fromStorage);
    yield* sql`INSERT INTO bot_item_events (id, item_id, bot_id, actor, kind, body, metadata_json, created_at)
      VALUES (${id}, ${item.id}, ${item.botId}, ${event.actor}, ${event.kind}, ${event.body ?? ""},
        ${metadata}, ${timestamp})`.pipe(fromStorage);
  });

  const list = Effect.fn("BotItemsService.list")(function* (
    input: typeof BotListTrackedItemsInput.Type,
  ) {
    return yield* transaction(
      input.botId,
      Effect.gen(function* () {
        const bot = yield* requireBot(input.botId);
        const items =
          yield* sql<ItemRow>`SELECT ${columns} FROM bot_items i WHERE i.bot_id = ${bot.id}
        AND (${input.includeClosed === true ? 1 : 0} = 1 OR i.closed_at IS NULL)
        ORDER BY i.last_activity_at DESC, i.number DESC`.pipe(fromStorage);
        const links = yield* sql<
          BotTrackedItemLink & { readonly itemId: string }
        >`SELECT ${linkColumns}, item_id AS "itemId"
        FROM bot_item_links WHERE bot_id = ${bot.id} ORDER BY created_at, rowid`.pipe(fromStorage);
        const linksByItem = Map.groupBy(links, (link) => link.itemId);
        const now = DateTime.toEpochMillis(yield* DateTime.now);
        return {
          items: items.map((item) =>
            summarize(item, linksByItem.get(item.id) ?? [], now, bot.itemsStaleDays ?? 5),
          ),
        };
      }),
    );
  });

  const get = Effect.fn("BotItemsService.get")(function* (key: ItemKey) {
    return yield* transaction(
      key.botId,
      Effect.gen(function* () {
        const bot = yield* requireBot(key.botId);
        return yield* detail(yield* findItem(key), bot.itemsStaleDays ?? 5, yield* DateTime.now);
      }),
    );
  });

  const create = Effect.fn("BotItemsService.create")(function* (
    input: typeof BotCreateTrackedItemInput.Type,
    actor: Actor = "owner",
  ) {
    if (input.sourceThreadId !== undefined) {
      const thread = yield* projection.findThread(input.sourceThreadId).pipe(fromStorage);
      if (thread?.botId !== input.botId || thread.deletedAt !== null) {
        return yield* new BotError({ reason: "invalid-item-thread" });
      }
    }
    return yield* transaction(
      input.botId,
      Effect.gen(function* () {
        const bot = yield* requireBot(input.botId);
        const id = yield* randomUuidV4;
        const now = yield* DateTime.now;
        const time = DateTime.formatIso(now);
        yield* sql`INSERT INTO bot_items
        (id, bot_id, number, title, body, status, source_thread_id, last_activity_at, created_at, updated_at)
        SELECT ${id}, ${bot.id}, COALESCE(MAX(number), 0) + 1, ${input.title}, ${input.body ?? ""},
          ${input.status ?? "in_progress"}, ${input.sourceThreadId ?? null}, ${time}, ${time}, ${time}
        FROM bot_items WHERE bot_id = ${bot.id}`.pipe(fromStorage);
        yield* addEvent({ id, botId: bot.id }, time, { actor, kind: "created" });
        return yield* detail(
          yield* findItem({ botId: bot.id, itemId: id }),
          bot.itemsStaleDays ?? 5,
          now,
        );
      }),
    );
  });

  const mutate = Effect.fn("BotItemsService.mutate")(function* (
    key: ItemKey,
    change: (
      item: ItemRow,
      timestamp: string,
    ) => ItemEffect<
      | {
          readonly fields?: ItemChange;
          readonly event?: Event;
        }
      | undefined
    >,
  ) {
    return yield* transaction(
      key.botId,
      Effect.gen(function* () {
        const bot = yield* requireBot(key.botId);
        const item = yield* findItem(key);
        const now = yield* DateTime.now;
        const timestamp = DateTime.formatIso(now);
        const result = yield* change(item, timestamp);
        if (result === undefined) return yield* detail(item, bot.itemsStaleDays ?? 5, now);
        const next = { ...item, ...result.fields };
        yield* sql`UPDATE bot_items SET title = ${next.title}, body = ${next.body}, status = ${next.status},
        snoozed_until = ${next.snoozedUntil}, closed_at = ${next.closedAt},
        last_activity_at = ${timestamp}, updated_at = ${timestamp} WHERE id = ${item.id}`.pipe(
          fromStorage,
        );
        if (result.event !== undefined) yield* addEvent(item, timestamp, result.event);
        return yield* detail(
          {
            ...next,
            lastActivityAt: timestamp,
            updatedAt: timestamp,
            eventCount: item.eventCount + (result.event === undefined ? 0 : 1),
          },
          bot.itemsStaleDays ?? 5,
          now,
        );
      }),
    );
  });

  const update = Effect.fn("BotItemsService.update")(function* (
    input: typeof BotUpdateTrackedItemInput.Type,
    actor: Actor = "owner",
  ) {
    return yield* mutate(input, (item) => {
      const title = input.title ?? item.title;
      const body = input.body ?? item.body;
      const status = item.closedAt === null ? (input.status ?? item.status) : item.status;
      return Effect.succeed(
        title === item.title && body === item.body && status === item.status
          ? undefined
          : {
              fields: { title, body, status },
              ...(status === item.status
                ? {}
                : {
                    event: {
                      actor,
                      kind: "status_changed",
                      body: status,
                      metadata: { previous: item.status },
                    },
                  }),
            },
      );
    });
  });

  const addComment = Effect.fn("BotItemsService.addComment")(function* (
    input: typeof BotCommentTrackedItemInput.Type,
    actor: Actor,
  ) {
    return yield* mutate(input, () =>
      Effect.succeed({
        ...(actor === "owner" && input.wakeBot !== false ? { fields: { snoozedUntil: null } } : {}),
        event: { actor, kind: "comment", body: input.body },
      }),
    );
  });

  const wake = Effect.fn("BotItemsService.wake")(function* (
    item: BotTrackedItemSummary,
    body: string,
  ) {
    const bot = yield* requireBot(item.botId);
    if (bot.archivedAt !== null) return;
    const source =
      item.sourceThreadId === null
        ? null
        : yield* projection.findThread(item.sourceThreadId).pipe(fromStorage);
    const thread =
      source?.botId === bot.id && source.archivedAt === null && source.deletedAt === null
        ? source
        : yield* bots
            .openPrimaryThread({ botId: bot.id })
            .pipe(
              Effect.flatMap(({ threadId }) => projection.findThread(threadId).pipe(fromStorage)),
            );
    if (
      thread === null ||
      thread.botId !== bot.id ||
      thread.archivedAt !== null ||
      thread.deletedAt !== null
    )
      return;
    const threads = yield* ThreadManagement.ThreadManagementService;
    const requestId = `bot-item:${yield* randomUuidV4}`;
    yield* threads.sendToThread({
      projectId: thread.projectId,
      threadId: thread.id,
      commandId: CommandId.make(requestId),
      messageId: MessageId.make(requestId),
      text: `[Bot Item #${item.number}: ${item.title}]\nOwner comment:\n${body}`,
      mode: "queue",
      attachments: [],
      createdBy: "user",
      creationSource: "server",
    });
  });

  const comment = Effect.fn("BotItemsService.comment")(function* (
    input: typeof BotCommentTrackedItemInput.Type,
  ) {
    const saved = yield* addComment(input, "owner");
    if (input.wakeBot !== false) {
      yield* wake(saved.item, input.body).pipe(
        Effect.catch(() =>
          Effect.logDebug("Could not wake Bot after saving item reply").pipe(
            Effect.annotateLogs("botId", input.botId),
          ),
        ),
      );
    }
    return saved;
  });
  const commentAsBot = Effect.fn("BotItemsService.commentAsBot")(function* (
    input: Omit<typeof BotCommentTrackedItemInput.Type, "wakeBot">,
  ) {
    return yield* addComment(input, "bot");
  });

  const snooze = Effect.fn("BotItemsService.snooze")(function* (
    input: typeof BotSnoozeTrackedItemInput.Type,
    actor: Actor = "owner",
  ) {
    return yield* mutate(input, (item) =>
      Effect.succeed(
        item.snoozedUntil === input.snoozedUntil
          ? undefined
          : {
              fields: { snoozedUntil: input.snoozedUntil },
              event: { actor, kind: "snoozed", body: input.snoozedUntil ?? "" },
            },
      ),
    );
  });

  const close = Effect.fn("BotItemsService.close")(function* (
    input: typeof BotCloseTrackedItemInput.Type,
    actor: Actor = "owner",
  ) {
    return yield* mutate(input, (item, timestamp) =>
      Effect.succeed(
        input.closed === (item.closedAt !== null)
          ? undefined
          : {
              fields: {
                closedAt: input.closed ? timestamp : null,
                status: input.closed ? "done" : "in_progress",
                snoozedUntil: null,
              },
              event: {
                actor,
                kind: input.closed ? "closed" : "reopened",
                body: input.comment ?? "",
              },
            },
      ),
    );
  });

  const link = Effect.fn("BotItemsService.link")(function* (
    input: typeof BotLinkTrackedItemInput.Type,
    actor: Actor = "owner",
    persistWait?: ItemEffect<void>,
  ) {
    return yield* mutate(
      input,
      Effect.fnUntraced(function* (item, timestamp) {
        if (persistWait !== undefined) yield* persistWait;
        const id = yield* randomUuidV4;
        const rows =
          yield* sql`INSERT INTO bot_item_links (id, item_id, bot_id, kind, ref, label, created_at)
        VALUES (${id}, ${item.id}, ${item.botId}, ${input.kind}, ${input.ref}, ${input.label ?? null}, ${timestamp})
        ON CONFLICT (item_id, kind, ref) DO NOTHING RETURNING id`.pipe(fromStorage);
        const moveToWaiting =
          persistWait !== undefined &&
          (item.status === "in_progress" || item.status === "needs_you");
        if (moveToWaiting) {
          yield* addEvent(item, timestamp, {
            actor,
            kind: "status_changed",
            body: "waiting",
            metadata: { previous: item.status },
          });
        }
        return rows.length === 0
          ? undefined
          : {
              ...(moveToWaiting ? { fields: { status: "waiting" as const } } : {}),
              event: {
                actor,
                kind: "linked",
                body: input.label ?? input.ref,
                metadata: { linkId: id },
              },
            };
      }),
    );
  });

  const unlink = Effect.fn("BotItemsService.unlink")(function* (
    input: typeof BotUnlinkTrackedItemInput.Type,
  ) {
    return yield* mutate(
      input,
      Effect.fnUntraced(function* (item) {
        const rows = yield* sql`DELETE FROM bot_item_links
        WHERE item_id = ${item.id} AND id = ${input.linkId} RETURNING id`.pipe(fromStorage);
        return rows.length === 0 ? undefined : {};
      }),
    );
  });

  const recordSystemEvent = Effect.fn("BotItemsService.recordSystemEvent")(function* (
    input: ItemKey & Omit<Event, "actor">,
    beforeRecord: ItemEffect<void> = Effect.void,
  ) {
    return yield* mutate(input, () =>
      beforeRecord.pipe(Effect.as({ event: { ...input, actor: "system" as const } })),
    );
  });

  return BotItemsService.of({
    list,
    get,
    create,
    update,
    comment,
    commentAsBot,
    snooze,
    close,
    link,
    linkWait: Effect.fn("BotItemsService.linkWait")(function* ({ waitId, ...input }, persistWait) {
      yield* link({ ...input, kind: "wait", ref: waitId }, "bot", persistWait);
    }),
    unlink,
    recordSystemEvent,
  });
});

export const layer = Layer.effect(BotItemsService, make);
