import {
  BotError,
  CommandId,
  MessageId,
  type BotCancelWaitInput,
  type BotCancelWaitResult,
  type BotId,
  type BotListWaitsInput,
  type BotListWaitsResult,
  type BotSummary,
  type BotWaitSummary,
  type ThreadId,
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
import * as BotItemsService from "./BotItemsService.ts";
import * as BotService from "./BotService.ts";
import * as BotWaitPullRequestProbe from "./BotWaitPullRequestProbe.ts";

type CreateInput = {
  readonly botId: BotId;
  readonly threadId: ThreadId;
  readonly item?: string | undefined;
  readonly kind: BotWaitSummary["kind"];
  readonly label?: string | undefined;
  readonly prompt: string;
  readonly wakeAt?: string | undefined;
  readonly delayMinutes?: number | undefined;
  readonly prUrl?: string | undefined;
  readonly deadlineMinutes?: number | undefined;
};
type PollServices = BotService.LaunchServices | ThreadManagement.ThreadManagementService;
type WaitRow = BotWaitSummary & { readonly baseline: string | null };
type Snapshot = typeof BotWaitPullRequestProbe.Snapshot.Type;
const jsonSnapshot = Schema.fromJsonString(BotWaitPullRequestProbe.Snapshot);
const fromStorage = Effect.mapError((cause: unknown) => new BotError({ reason: "storage", cause }));

export class BotWaitsService extends Context.Service<
  BotWaitsService,
  {
    readonly list: (
      input: typeof BotListWaitsInput.Type,
    ) => Effect.Effect<typeof BotListWaitsResult.Type, BotError>;
    readonly create: (input: CreateInput) => Effect.Effect<BotWaitSummary, BotError>;
    readonly cancel: (
      input: typeof BotCancelWaitInput.Type,
    ) => Effect.Effect<typeof BotCancelWaitResult.Type, BotError>;
    readonly pollDueWaits: () => Effect.Effect<void, never, PollServices>;
  }
>()("t3/bots/BotWaitsService") {}

const parsePullRequest = (input: string | undefined) => {
  const value = input?.trim() ?? "";
  const match =
    /^(?:https:\/\/github\.com\/([\w-]+)\/([\w.-]+)\/pull\/(\d+)\/?|([\w-]+)\/([\w.-]+)#(\d+))$/iu.exec(
      value,
    );
  const owner = match?.[1] ?? match?.[4];
  const repo = match?.[2] ?? match?.[5];
  const number = Number(match?.[3] ?? match?.[6]);
  if (
    !owner ||
    !repo ||
    repo === "." ||
    repo === ".." ||
    !Number.isSafeInteger(number) ||
    number < 1
  ) {
    return null;
  }
  return { owner, repo, number, url: `https://github.com/${owner}/${repo}/pull/${number}` };
};

const changeReason = (baseline: Snapshot, current: Snapshot) => {
  if (current.state !== baseline.state && current.state !== "open") {
    return current.state === "merged" ? "Pull request merged" : "Pull request closed";
  }
  if (
    (current.checksState === "passed" || current.checksState === "failed") &&
    (current.checksState !== baseline.checksState ||
      (current.headSha !== null && current.headSha !== baseline.headSha))
  ) {
    return current.checksState === "passed" ? "Checks passed" : "Checks failed";
  }
  if (current.mergeable === false && baseline.mergeable !== false) return "Merge conflict appeared";
  if (current.reviewCount > baseline.reviewCount) return "New pull request review";
  if (current.commentCount > baseline.commentCount) return "New pull request comment";
  return null;
};

const inBounds = (value: number, min: number, max: number) =>
  Number.isInteger(value) && value >= min && value <= max;

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const bots = yield* BotService.BotService;
  const items = yield* BotItemsService.BotItemsService;
  const projection = yield* ProjectionStore.ProjectionStoreV2;
  const pr = yield* BotWaitPullRequestProbe.BotWaitPullRequestProbe;
  const lock = yield* KeyedLock.make<BotId>();
  const now = DateTime.now.pipe(Effect.map(DateTime.formatIso));

  const columns = sql`w.id, w.bot_id AS "botId", w.thread_id AS "threadId", w.item_id AS "itemId",
    i.number AS "itemNumber", w.kind, w.label, w.prompt, w.pr_url AS "prUrl", w.wake_at AS "wakeAt",
    w.status, w.outcome_summary AS "outcomeSummary", w.created_at AS "createdAt",
    w.updated_at AS "updatedAt", w.ended_at AS "endedAt"`;
  const probe = Effect.fn("BotWaitsService.probe")(function* (
    reference: NonNullable<ReturnType<typeof parsePullRequest>>,
  ) {
    return yield* pr.probe(reference).pipe(
      Effect.timeoutOrElse({
        duration: "15 seconds",
        orElse: () => Effect.fail(new BotError({ reason: "pr-unavailable" })),
      }),
    );
  });
  const requireBot = Effect.fn("BotWaitsService.requireBot")(function* (botId: BotId) {
    return (yield* bots.findSummary(botId)) ?? (yield* new BotError({ reason: "not-found" }));
  });
  const list = Effect.fn("BotWaitsService.list")(function* (input: typeof BotListWaitsInput.Type) {
    yield* requireBot(input.botId);
    const active = input.includeEnded ? sql`` : sql`AND w.status = 'waiting'`;
    const waits = yield* sql<BotWaitSummary>`SELECT ${columns}
      FROM bot_waits w LEFT JOIN bot_items i ON i.id = w.item_id
      WHERE w.bot_id = ${input.botId} ${active} ORDER BY w.created_at DESC, w.rowid DESC`.pipe(
      fromStorage,
    );
    return { waits };
  });

  const create = Effect.fn("BotWaitsService.create")(function* (input: CreateInput) {
    const { botId, threadId, kind, prompt } = input;
    const bot = yield* requireBot(botId);
    if (bot.archivedAt !== null) return yield* new BotError({ reason: "archived" });
    if ((yield* bots.requireForThread(threadId)) !== botId) {
      return yield* new BotError({ reason: "not-bound" });
    }
    const reference = kind === "pull_request" ? parsePullRequest(input.prUrl) : null;
    const deadline = input.deadlineMinutes ?? 120;
    let baseline: string | null = null;
    if (kind === "pull_request") {
      if (!inBounds(deadline, 5, 1440))
        return yield* new BotError({ reason: "invalid-pr-deadline" });
      if (reference === null) return yield* new BotError({ reason: "invalid-pr-url" });
      baseline = yield* Schema.encodeEffect(jsonSnapshot)(yield* probe(reference)).pipe(
        fromStorage,
      );
    }
    return yield* lock.withLock(
      botId,
      Effect.gen(function* () {
        if ((yield* requireBot(botId)).archivedAt !== null) {
          return yield* new BotError({ reason: "archived" });
        }
        const createdAt = yield* now;
        const start = Date.parse(createdAt);
        const delay = input.delayMinutes;
        const absoluteTime = input.wakeAt;
        const wakeMs =
          kind === "pull_request"
            ? start + deadline * 60_000
            : absoluteTime === undefined && delay !== undefined && inBounds(delay, 1, 43_200)
              ? start + delay * 60_000
              : delay === undefined &&
                  absoluteTime !== undefined &&
                  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}.*(?:Z|[+-]\d{2}:\d{2})$/u.test(absoluteTime)
                ? Date.parse(absoluteTime)
                : NaN;
        if (!Number.isFinite(wakeMs) || wakeMs <= start) {
          return yield* new BotError({ reason: "invalid-wake-time" });
        }
        const wakeAt = DateTime.formatIso(DateTime.makeUnsafe(wakeMs));
        const label =
          input.label?.trim() ||
          (reference === null
            ? "Timer"
            : `${reference.owner}/${reference.repo}#${reference.number}`);
        const id = yield* randomUuidV4;
        const item =
          input.item === undefined ? null : (yield* items.get({ botId, itemId: input.item })).item;
        const prUrl = reference?.url ?? null;
        const insert = sql`INSERT INTO bot_waits
        (id, bot_id, thread_id, item_id, kind, label, prompt, pr_url, pr_owner, pr_repo,
         pr_number, pr_baseline_json, wake_at, status, created_at, updated_at)
        VALUES (${id}, ${botId}, ${threadId}, ${item?.id ?? null}, ${kind}, ${label}, ${prompt},
          ${prUrl}, ${reference?.owner ?? null}, ${reference?.repo ?? null}, ${reference?.number ?? null},
          ${baseline}, ${wakeAt}, 'waiting', ${createdAt}, ${createdAt})`.pipe(
          fromStorage,
          Effect.asVoid,
        );
        if (item === null) yield* insert;
        else yield* items.linkWait({ botId, itemId: item.id, waitId: id, label }, insert);
        return {
          id,
          botId,
          threadId,
          itemId: item?.id ?? null,
          itemNumber: item?.number ?? null,
          kind,
          label,
          prompt,
          prUrl,
          wakeAt,
          status: "waiting" as const,
          outcomeSummary: null,
          createdAt,
          updatedAt: createdAt,
          endedAt: null,
        };
      }),
    );
  });

  const end = Effect.fn("BotWaitsService.end")(function* (
    wait: BotWaitSummary,
    status: Exclude<BotWaitSummary["status"], "waiting">,
    outcomeSummary: string,
    eventBody: string,
  ) {
    const endedAt = yield* now;
    const finalize = sql`UPDATE bot_waits
      SET status = ${status}, outcome_summary = ${outcomeSummary}, updated_at = ${endedAt}, ended_at = ${endedAt}
      WHERE id = ${wait.id} AND status = 'waiting' RETURNING id`.pipe(
      fromStorage,
      Effect.flatMap((rows) =>
        rows.length === 0 ? Effect.fail(new BotError({ reason: "wait-ended" })) : Effect.void,
      ),
    );
    // Acquire the item lock before the transaction that writes both the wait and its item event.
    const itemId =
      wait.itemId === null
        ? yield* finalize.pipe(Effect.as(null))
        : yield* items
            .recordSystemEvent(
              {
                botId: wait.botId,
                itemId: wait.itemId,
                kind: "wait_ended",
                body: eventBody,
                metadata: { waitId: wait.id, status },
              },
              finalize,
            )
            .pipe(
              Effect.map(({ item }) => item.id),
              Effect.catchIf(
                (error) => error.reason === "item-not-found",
                () => finalize.pipe(Effect.as(null)),
              ),
            );
    return {
      ...wait,
      itemId,
      itemNumber: itemId === null ? null : wait.itemNumber,
      status,
      outcomeSummary,
      updatedAt: endedAt,
      endedAt,
    };
  });

  const cancel = Effect.fn("BotWaitsService.cancel")(function* (
    input: typeof BotCancelWaitInput.Type,
  ) {
    return yield* lock.withLock(
      input.botId,
      Effect.gen(function* () {
        const [wait] = yield* sql<BotWaitSummary>`SELECT ${columns}
        FROM bot_waits w LEFT JOIN bot_items i ON i.id = w.item_id
        WHERE w.id = ${input.waitId} AND w.bot_id = ${input.botId}`.pipe(fromStorage);
        if (!wait) return yield* new BotError({ reason: "wait-not-found" });
        const ended = yield* end(
          wait,
          "cancelled",
          "Wait cancelled",
          `Wait cancelled: ${wait.label}`,
        );
        return { wait: ended };
      }),
    );
  });

  const liveThread = Effect.fn("BotWaitsService.liveThread")(function* (
    botId: BotId,
    threadId: ThreadId | null,
  ) {
    if (threadId === null) return null;
    const thread = yield* projection.findThread(threadId).pipe(fromStorage);
    return thread?.botId === botId && thread.archivedAt === null && thread.deletedAt === null
      ? thread
      : null;
  });

  const notify = Effect.fn("BotWaitsService.notify")(function* (
    wait: WaitRow,
    status: "fired" | "expired",
    reason: string,
  ) {
    const bot: BotSummary | undefined = yield* bots.findSummary(wait.botId);
    if (!bot || bot.archivedAt !== null) return;
    const source = yield* liveThread(bot.id, wait.threadId);
    const thread =
      source ??
      (status === "expired"
        ? yield* liveThread(bot.id, bot.primaryThreadId)
        : yield* bots
            .openPrimaryThread({ botId: bot.id })
            .pipe(Effect.flatMap(({ threadId }) => liveThread(bot.id, threadId))));
    if (!thread) return;
    const id = `bot-wait:${wait.id}`;
    const commandId = CommandId.make(id);
    const messageId = MessageId.make(id);
    const threads = yield* ThreadManagement.ThreadManagementService;
    if (status === "expired") {
      yield* threads.postBotNotification({
        commandId,
        messageId,
        threadId: thread.id,
        botId: bot.id,
        text: `[Bot PR Wait expired: ${wait.label}]\n${reason}`,
      });
      return;
    }
    const heading =
      wait.kind === "timer"
        ? `Bot Wait fired: ${wait.label}`
        : // oxlint-disable-next-line t3code/no-em-dash-copy -- Preserve the Bot PR wake message format.
          `Bot PR Wait fired: ${wait.label} — ${reason}`;
    yield* threads.sendToThread({
      projectId: thread.projectId,
      commandId,
      messageId,
      threadId: thread.id,
      text: `[${heading}]\n${wait.prompt}`,
      mode: "queue",
      attachments: [],
      createdBy: "system",
      creationSource: "server",
    });
  });

  const pollWait = Effect.fn("BotWaitsService.pollWait")(function* (
    wait: WaitRow,
    paused: boolean,
  ) {
    let status: "expired" | "fired" = "fired";
    let reason: string | null = null;
    if (paused) {
      if (wait.kind === "pull_request" && wait.wakeAt <= (yield* now)) {
        yield* end(
          wait,
          "expired",
          "Wait expired before any change",
          `Wait expired: ${wait.label}`,
        );
      }
      return;
    }
    if (wait.kind === "timer") {
      if (wait.wakeAt <= (yield* now)) reason = "Timer reached";
    } else {
      if (wait.wakeAt > (yield* now)) {
        const reference = parsePullRequest(wait.prUrl ?? undefined);
        if (reference === null || wait.baseline === null) return;
        const baseline = yield* Schema.decodeEffect(jsonSnapshot)(wait.baseline).pipe(fromStorage);
        const current = yield* probe(reference);
        reason = changeReason(baseline, current);
      }
      if (wait.wakeAt <= (yield* now)) {
        status = "expired";
        reason = "Wait expired before any change";
      }
    }
    if (reason === null) return;
    yield* end(wait, status, reason, `Wait ${status}: ${wait.label} (${reason})`);
    yield* notify(wait, status, reason);
  });

  const pollDueWaits = Effect.fn("BotWaitsService.pollDueWaits")(
    function* () {
      const timestamp = yield* now;
      const candidates = yield* sql<{
        botId: BotId;
      }>`SELECT DISTINCT bot_id AS "botId" FROM bot_waits
      WHERE status = 'waiting' AND (wake_at <= ${timestamp} OR kind = 'pull_request')`;
      yield* Effect.forEach(
        candidates,
        ({ botId }) =>
          lock
            .withLock(
              botId,
              Effect.gen(function* () {
                const paused = (yield* requireBot(botId)).enabled === false;
                const waits = yield* sql<WaitRow>`SELECT ${columns}, w.pr_baseline_json AS baseline
          FROM bot_waits w LEFT JOIN bot_items i ON i.id = w.item_id
          WHERE w.bot_id = ${botId} AND w.status = 'waiting'
            AND (w.wake_at <= ${timestamp} OR w.kind = 'pull_request') ORDER BY w.wake_at ASC`;
                yield* Effect.forEach(
                  waits,
                  (wait) =>
                    pollWait(wait, paused).pipe(
                      Effect.catchCause((cause) =>
                        Effect.logWarning("Bot wait poll failed.", cause).pipe(
                          Effect.annotateLogs({ waitId: wait.id }),
                        ),
                      ),
                    ),
                  { discard: true },
                );
              }),
            )
            .pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning("Could not poll waits for Bot.", cause),
              ),
            ),
        { discard: true, concurrency: 4 },
      );
    },
    Effect.catchCause((cause) => Effect.logWarning("Could not scan Bot waits.", cause)),
  );

  return BotWaitsService.of({ create, list, cancel, pollDueWaits });
});

export const layer = Layer.effect(BotWaitsService, make);
export const layerPoller = Layer.effectDiscard(
  Effect.gen(function* () {
    const waits = yield* BotWaitsService;
    yield* Effect.sleep("30 seconds").pipe(
      Effect.andThen(waits.pollDueWaits()),
      Effect.forever,
      Effect.forkScoped,
    );
  }),
);
