import {
  type BotLinearBinding,
  type BotLinearConfig,
  BotLinearError,
  type BotLinearTestConnectionResult,
  type BotLinearUpsertInput,
  type BotId,
  CommandId,
  type IsoDateTime,
  IssueTrackerKind,
  type LinearWhoCanAskMode,
  managedPolicyDeniedMessage,
  MessageId,
  type OrchestrationV2Run,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts";
import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import { truncate } from "@t3tools/shared/String";
import * as IssueTrackerHost from "@t3tools/source-control-core/server/IssueTrackerHost";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";
import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as EventSink from "../../orchestration-v2/EventSink.ts";
import * as ProjectionStore from "../../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as IssueTrackerBindings from "../../persistence/IssueTrackerBindings.ts";
import * as ManagedPolicy from "../../policy/ManagedPolicy.ts";
import {
  ScheduledTaskWebhookOrigin,
  WEBHOOK_ROUTE_PREFIX,
} from "../../scheduledTasks/ScheduledTaskService.ts";
import * as BotService from "../BotService.ts";
import * as LinearApi from "./linearClient.ts";
import {
  hashToken,
  isFreshWebhookTimestamp,
  matchesToken,
  verifyLinearSignature,
} from "./linearCrypto.ts";
import {
  isAllowedActor,
  issueFromEvent,
  linearIssueUrl,
  matchesTeam,
  parseBody,
  parseEvent,
  triggerFor,
  type TriggerKind,
} from "./linearEvents.ts";
import { secretName } from "./linearStorage.ts";

export const HOOK_PREFIX = "bot-linear:";

type Key = { readonly botId: BotId };
type WebhookRequest = {
  readonly hookId: string;
  readonly token: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly rawBody: Uint8Array;
  readonly relayReceivedAt?: string;
};
type WebhookResult =
  | { readonly _tag: "ignored"; readonly reason: string }
  | {
      readonly _tag:
        | "accepted"
        | "not_found"
        | "invalid"
        | "rejected_signature"
        | "blocked_by_policy";
    };
type Run = Pick<OrchestrationV2Run, "id" | "threadId" | "status">;
type ExplicitReply = { readonly threadId: ThreadId; readonly message: string };

export class LinearBotService extends Context.Service<
  LinearBotService,
  {
    readonly get: (
      input: Key,
      revealWebhook: boolean,
    ) => Effect.Effect<{ readonly config: BotLinearConfig | null }, BotLinearError>;
    readonly upsert: (
      input: BotLinearUpsertInput,
    ) => Effect.Effect<{ readonly config: BotLinearConfig }, BotLinearError>;
    readonly remove: (input: Key) => Effect.Effect<Key, BotLinearError>;
    readonly rotateWebhookToken: (
      input: Key,
    ) => Effect.Effect<{ readonly config: BotLinearConfig }, BotLinearError>;
    readonly testConnection: (
      input: Key,
    ) => Effect.Effect<typeof BotLinearTestConnectionResult.Type, BotLinearError>;
    readonly listBindings: (
      input: Key,
    ) => Effect.Effect<{ readonly bindings: ReadonlyArray<BotLinearBinding> }, BotLinearError>;
    readonly handleWebhook: (input: WebhookRequest) => Effect.Effect<WebhookResult, BotLinearError>;
    readonly handleRunTerminal: (run: Run) => Effect.Effect<void, BotLinearError>;
    readonly recoverReplies: () => Effect.Effect<void, BotLinearError>;
    readonly replyFromThread: (
      input: ExplicitReply,
    ) => Effect.Effect<
      { readonly commentId: string; readonly issueIdentifier: string },
      BotLinearError
    >;
  }
>()("t3/bots/linear/LinearBotService") {}

type Channel = {
  readonly bot_id: BotId;
  readonly enabled: number;
  readonly hook_id: string;
  readonly hook_token_hash: string;
  readonly trigger_mention: number;
  readonly mention_handle: string;
  readonly trigger_label: string | null;
  readonly trigger_on_issue_created: number;
  readonly trigger_on_assigned: number;
  readonly trigger_on_state_changed: number;
  readonly team_keys_json: string | null;
  readonly who_can_ask_mode: LinearWhoCanAskMode;
  readonly allowed_actor_ids_json: string | null;
  readonly viewer_id: string | null;
  readonly viewer_name: string | null;
  readonly viewer_email: string | null;
  readonly org_name: string | null;
  readonly last_event_at: IsoDateTime | null;
  readonly last_error: string | null;
  readonly created_at: IsoDateTime;
  readonly updated_at: IsoDateTime;
};
type Delivery = {
  readonly delivery_id: string;
  readonly bot_id: BotId;
  readonly issue_id: string;
  readonly issue_identifier: string;
  readonly issue_url: string | null;
  readonly trigger_kind: TriggerKind;
  readonly actor_id: string | null;
  readonly actor_name: string | null;
  readonly thread_id: ThreadId;
  readonly run_id: RunId | null;
  readonly reply_status: "pending" | "replied" | "suppressed" | "failed";
};

const Secrets = Schema.fromJsonString(
  Schema.Struct({
    apiKey: Schema.optionalKey(Schema.String),
    signingSecret: Schema.optionalKey(Schema.String),
    webhookToken: Schema.String,
  }),
);
type Secrets = typeof Secrets.Type;
const decodeSecrets = Schema.decodeUnknownEffect(Secrets);
const encodeSecrets = Schema.encodeEffect(Secrets);
const decodeList = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Schema.String)));
const readList = (text: string | null) => Option.getOrElse(decodeList(text), () => []);
const encodeList = (values: ReadonlyArray<string>) =>
  JSON.stringify([...new Set(values.map((value) => value.trim().toLowerCase()).filter(Boolean))]);
const triggers = (row: Channel) => ({
  triggerMention: row.trigger_mention === 1,
  mentionHandle: row.mention_handle,
  triggerLabel: row.trigger_label,
  triggerOnIssueCreated: row.trigger_on_issue_created === 1,
  triggerOnAssigned: row.trigger_on_assigned === 1,
  triggerOnStateChanged: row.trigger_on_state_changed === 1,
});
const messageId = (deliveryId: string) => MessageId.make("linear:" + deliveryId);
const deliveryKey = (botId: BotId, delivery: string) =>
  hashToken(JSON.stringify([botId, delivery]));
const linearKind = IssueTrackerKind.make("linear");
const storageError = () =>
  new BotLinearError({ message: "Could not access Linear channel storage." });
const noChannel = () => new BotLinearError({ message: "This Bot has no Linear channel." });
const noBinding = () =>
  new BotLinearError({ message: "This thread is not linked to a Linear issue." });
const inline = (value: string, max = 256) => truncate(value.replace(/\s+/g, " ").trim(), max);
const markdownName = (value: string) => inline(value).replace(/[\\`*_{}[\]()<>#+.!|~@-]/g, "\\$&");

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* ServerSecretStore.ServerSecretStore;
  const bots = yield* BotService.BotService;
  const projection = yield* ProjectionStore.ProjectionStoreV2;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const launchContext = yield* Effect.context<
    BotService.LaunchServices | ThreadManagement.ThreadManagementService
  >();
  const api = yield* LinearApi.LinearBotApiClient;
  const issueTracker = yield* IssueTrackerHost.IssueTrackerHost;
  const accounts = yield* IssueTrackerBindings.IssueTrackerBindingsRepository;
  const policy = yield* ManagedPolicy.ManagedPolicy;
  const origin = yield* ScheduledTaskWebhookOrigin;
  const random = yield* SecureRandom.SecureRandom;
  const lock = yield* KeyedLock.make<BotId>();
  const replyLock = yield* KeyedLock.make<BotId>();
  const now = DateTime.now.pipe(Effect.map(DateTime.formatIso));
  const organization = ManagedPolicy.deniedBy(policy, "webhookTasks");
  const denied =
    organization === undefined
      ? undefined
      : managedPolicyDeniedMessage(organization, "webhook channels");
  const requirePolicy =
    denied === undefined ? Effect.void : Effect.fail(new BotLinearError({ message: denied }));
  const token = random.randomBytes(32).pipe(
    Effect.map((value) => Buffer.from(value).toString("base64url")),
    Effect.mapError(storageError),
  );

  const readChannel = Effect.fn("LinearBotService.readChannel")(function* (botId: BotId) {
    const [row] = yield* sql<Channel>`SELECT * FROM bot_linear_channels WHERE bot_id = ${botId}`;
    return row;
  }, Effect.mapError(storageError));

  const requireChannel = Effect.fn("LinearBotService.requireChannel")(function* (botId: BotId) {
    const row = yield* readChannel(botId);
    if (!row) return yield* noChannel();
    return row;
  });

  const readSecrets = Effect.fn("LinearBotService.readSecrets")(function* (botId: BotId) {
    const bytes = yield* store.get(secretName(botId));
    return Option.isNone(bytes)
      ? undefined
      : yield* decodeSecrets(new TextDecoder().decode(bytes.value));
  }, Effect.mapError(storageError));

  const saveSecrets = Effect.fn("LinearBotService.saveSecrets")(function* (
    botId: BotId,
    secrets: Secrets,
  ) {
    yield* store.set(secretName(botId), new TextEncoder().encode(yield* encodeSecrets(secrets)));
  }, Effect.mapError(storageError));

  const apiKeyFor = Effect.fn("LinearBotService.apiKeyFor")(function* (value: Secrets | undefined) {
    if (value?.apiKey) return value.apiKey;
    const fallback = yield* issueTracker.credentials
      .get(linearKind)
      .pipe(Effect.mapError(storageError));
    if (Option.isSome(fallback) && fallback.value.token.trim()) return fallback.value.token;
    const available = yield* accounts.listAccounts.pipe(Effect.mapError(storageError));
    for (const account of available) {
      if (account.tracker !== linearKind) continue;
      const credential = yield* issueTracker.credentials
        .get(linearKind)
        .pipe(
          Effect.provideService(IssueTrackerHost.IssueTrackerAccount, account.accountId),
          Effect.mapError(storageError),
        );
      if (Option.isSome(credential) && credential.value.token.trim()) return credential.value.token;
    }
    return yield* new BotLinearError({
      message: "Add a Linear API key or connect a Linear account in environment settings.",
    });
  });

  const config = Effect.fn("LinearBotService.config")(function* (
    row: Channel,
    value: Secrets | undefined,
    reveal: boolean,
  ): Effect.fn.Return<BotLinearConfig> {
    const base = reveal ? yield* origin : undefined;
    const hook = encodeURIComponent(row.hook_id);
    const bearer =
      reveal && value && matchesToken(value.webhookToken, row.hook_token_hash)
        ? value.webhookToken
        : undefined;
    const suffix = bearer ? `${hook}/${bearer}` : hook;
    return {
      botId: row.bot_id,
      enabled: row.enabled === 1,
      hasApiKey: Boolean(value?.apiKey),
      hasSigningSecret: Boolean(value?.signingSecret),
      ...triggers(row),
      teamKeys: readList(row.team_keys_json),
      whoCanAskMode: row.who_can_ask_mode,
      allowedActorIds: readList(row.allowed_actor_ids_json),
      viewerId: row.viewer_id,
      viewerName: row.viewer_name,
      viewerEmail: row.viewer_email,
      orgName: row.org_name,
      webhook: {
        path: `${WEBHOOK_ROUTE_PREFIX}/${suffix}`,
        url: bearer && base?.relayHookBaseUrl ? `${base.relayHookBaseUrl}/${suffix}` : null,
      },
      lastEventAt: row.last_event_at,
      lastError: row.last_error,
      ...(denied === undefined ? {} : { blockedByPolicy: denied }),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  });

  const get = Effect.fn("LinearBotService.get")(function* ({ botId }: Key, reveal: boolean) {
    return yield* lock.withLock(
      botId,
      Effect.gen(function* () {
        const row = yield* readChannel(botId);
        return { config: row ? yield* config(row, yield* readSecrets(botId), reveal) : null };
      }),
    );
  });

  const upsert = Effect.fn("LinearBotService.upsert")(function* (input: BotLinearUpsertInput) {
    yield* requirePolicy;
    const { botId } = input;
    return yield* replyLock.withLock(
      botId,
      lock.withLock(
        botId,
        Effect.gen(function* () {
          if (!(yield* bots.findSummary(botId).pipe(Effect.mapError(storageError)))) {
            return yield* new BotLinearError({ message: "This Bot does not exist." });
          }
          const previous = yield* readChannel(botId);
          const old = yield* readSecrets(botId);
          const apiKey = input.clearApiKey ? undefined : (input.apiKey ?? old?.apiKey);
          const signingSecret = input.clearSigningSecret
            ? undefined
            : (input.signingSecret ?? old?.signingSecret);
          const value: Secrets = {
            webhookToken: old?.webhookToken ?? (yield* token),
            ...(apiKey === undefined ? {} : { apiKey }),
            ...(signingSecret === undefined ? {} : { signingSecret }),
          };
          const resetIdentity = apiKey !== old?.apiKey;
          const updatedAt = yield* now;
          const mention = input.triggerMention ?? previous?.trigger_mention !== 0;
          const label =
            input.triggerLabel === undefined
              ? (previous?.trigger_label ?? null)
              : input.triggerLabel;
          const created = input.triggerOnIssueCreated ?? previous?.trigger_on_issue_created === 1;
          const assigned = input.triggerOnAssigned ?? previous?.trigger_on_assigned === 1;
          const state = input.triggerOnStateChanged ?? previous?.trigger_on_state_changed === 1;
          yield* saveSecrets(botId, value);
          yield* sql`INSERT INTO bot_linear_channels (
        bot_id, enabled, hook_id, hook_token_hash, trigger_mention, mention_handle, trigger_label,
        trigger_on_issue_created, trigger_on_assigned, trigger_on_state_changed, team_keys_json,
        who_can_ask_mode, allowed_actor_ids_json, created_at, updated_at
      ) VALUES (
        ${botId}, ${Number(input.enabled)}, ${HOOK_PREFIX + botId}, ${hashToken(value.webhookToken)}, ${Number(mention)},
        ${input.mentionHandle?.trim() ?? previous?.mention_handle ?? ""}, ${label},
        ${Number(created)}, ${Number(assigned)}, ${Number(state)},
        ${input.teamKeys === undefined ? (previous?.team_keys_json ?? null) : encodeList(input.teamKeys)},
        ${input.whoCanAskMode ?? previous?.who_can_ask_mode ?? "everyone"},
        ${input.allowedActorIds === undefined ? (previous?.allowed_actor_ids_json ?? null) : encodeList(input.allowedActorIds)},
        ${updatedAt}, ${updatedAt}
      ) ON CONFLICT (bot_id) DO UPDATE SET
        enabled = excluded.enabled, hook_token_hash = excluded.hook_token_hash,
        trigger_mention = excluded.trigger_mention, mention_handle = excluded.mention_handle,
        trigger_label = excluded.trigger_label, trigger_on_issue_created = excluded.trigger_on_issue_created,
        trigger_on_assigned = excluded.trigger_on_assigned, trigger_on_state_changed = excluded.trigger_on_state_changed,
        team_keys_json = excluded.team_keys_json, who_can_ask_mode = excluded.who_can_ask_mode,
        allowed_actor_ids_json = excluded.allowed_actor_ids_json, updated_at = excluded.updated_at,
        viewer_id = CASE WHEN ${Number(resetIdentity)} THEN NULL ELSE viewer_id END,
        viewer_name = CASE WHEN ${Number(resetIdentity)} THEN NULL ELSE viewer_name END,
        viewer_email = CASE WHEN ${Number(resetIdentity)} THEN NULL ELSE viewer_email END,
        org_name = CASE WHEN ${Number(resetIdentity)} THEN NULL ELSE org_name END,
        last_error = CASE WHEN ${Number(resetIdentity)} THEN NULL ELSE last_error END
      `.pipe(
            Effect.mapError(storageError),
            Effect.onError(() =>
              old
                ? saveSecrets(botId, old).pipe(Effect.ignore)
                : store.remove(secretName(botId)).pipe(Effect.ignore),
            ),
          );
          return { config: yield* config(yield* requireChannel(botId), value, true) };
        }).pipe(Effect.uninterruptible),
      ),
    );
  });

  const remove = Effect.fn("LinearBotService.remove")(function* ({ botId }: Key) {
    return yield* replyLock.withLock(
      botId,
      lock.withLock(
        botId,
        Effect.gen(function* () {
          yield* sql.withTransaction(
            Effect.gen(function* () {
              yield* sql`DELETE FROM bot_linear_deliveries WHERE bot_id = ${botId}`;
              yield* sql`DELETE FROM bot_linear_bindings WHERE bot_id = ${botId}`;
              yield* sql`DELETE FROM bot_linear_channels WHERE bot_id = ${botId}`;
              yield* store.remove(secretName(botId));
            }),
          );
          return { botId };
        }).pipe(Effect.mapError(storageError), Effect.uninterruptible),
      ),
    );
  });

  const rotateWebhookToken = Effect.fn("LinearBotService.rotateWebhookToken")(function* ({
    botId,
  }: Key) {
    yield* requirePolicy;
    return yield* lock.withLock(
      botId,
      Effect.gen(function* () {
        yield* requireChannel(botId);
        const old = yield* readSecrets(botId);
        if (!old) return yield* storageError();
        const value = { ...old, webhookToken: yield* token };
        yield* saveSecrets(botId, value);
        yield* sql`UPDATE bot_linear_channels SET hook_token_hash = ${hashToken(value.webhookToken)},
        updated_at = ${yield* now} WHERE bot_id = ${botId}`.pipe(
          Effect.mapError(storageError),
          Effect.onError(() => saveSecrets(botId, old).pipe(Effect.ignore)),
        );
        return { config: yield* config(yield* requireChannel(botId), value, true) };
      }).pipe(Effect.uninterruptible),
    );
  });

  const testConnection = Effect.fn("LinearBotService.testConnection")(function* ({ botId }: Key) {
    yield* requirePolicy;
    yield* requireChannel(botId);
    const before = yield* readSecrets(botId);
    const result = yield* apiKeyFor(before).pipe(Effect.flatMap(api.testConnection), Effect.result);
    const identity = Result.isSuccess(result)
      ? result.success
      : { viewerId: null, viewerName: null, viewerEmail: null, orgName: null };
    const error = Result.isFailure(result) ? result.failure.message : null;
    return yield* lock.withLock(
      botId,
      Effect.gen(function* () {
        const after = yield* readSecrets(botId);
        if (
          after === undefined ||
          after.webhookToken !== before?.webhookToken ||
          after.apiKey !== before.apiKey
        ) {
          return yield* new BotLinearError({
            message: "The Linear configuration changed while testing it.",
          });
        }
        yield* sql`UPDATE bot_linear_channels SET viewer_id = ${identity.viewerId}, viewer_name = ${identity.viewerName},
        viewer_email = ${identity.viewerEmail}, org_name = ${identity.orgName}, last_error = ${error},
        updated_at = ${yield* now} WHERE bot_id = ${botId}`.pipe(Effect.mapError(storageError));
        return { ...identity, ok: Result.isSuccess(result), error };
      }),
    );
  });

  const bindingColumns = sql`SELECT bot_id AS botId, issue_id AS issueId, issue_identifier AS issueIdentifier,
    issue_title AS issueTitle, issue_url AS issueUrl, thread_id AS threadId, last_actor_id AS lastActorId,
    last_actor_name AS lastActorName, updated_at AS updatedAt FROM bot_linear_bindings`;
  const listBindings = Effect.fn("LinearBotService.listBindings")(function* ({ botId }: Key) {
    const bindings = yield* sql<BotLinearBinding>`${bindingColumns} WHERE bot_id = ${botId}
      ORDER BY updated_at DESC, issue_identifier`;
    return { bindings };
  }, Effect.mapError(storageError));

  const handleWebhook = Effect.fn("LinearBotService.handleWebhook")(function* (
    input: WebhookRequest,
  ): Effect.fn.Return<WebhookResult, BotLinearError> {
    if (denied !== undefined) return { _tag: "blocked_by_policy" };
    const [match] =
      yield* sql<Key>`SELECT bot_id AS botId FROM bot_linear_channels WHERE hook_id = ${input.hookId}`.pipe(
        Effect.mapError(storageError),
      );
    if (!match) return { _tag: "not_found" };
    const { botId } = match;
    const receivedAt =
      input.relayReceivedAt === undefined
        ? yield* Clock.currentTimeMillis
        : Date.parse(input.relayReceivedAt);
    return yield* lock.withLock(
      botId,
      Effect.gen(function* (): Effect.fn.Return<WebhookResult, BotLinearError> {
        const row = yield* readChannel(botId);
        if (!row || !matchesToken(input.token, row.hook_token_hash)) return { _tag: "not_found" };
        const value = yield* readSecrets(botId);
        if (!value) return { _tag: "not_found" };
        if (
          value.signingSecret &&
          !verifyLinearSignature(input.headers, value.signingSecret, input.rawBody)
        )
          return { _tag: "rejected_signature" };
        const event = parseEvent(
          Option.getOrUndefined(parseBody(new TextDecoder().decode(input.rawBody))),
        );
        if (!event) return { _tag: "invalid" };
        if (value.signingSecret && !isFreshWebhookTimestamp(event.webhookTimestamp, receivedAt))
          return { _tag: "rejected_signature" };
        const bot = yield* bots.findSummary(botId).pipe(Effect.mapError(storageError));
        if (row.enabled !== 1 || !bot || bot.enabled === false || bot.archivedAt !== null)
          return { _tag: "ignored", reason: "disabled" };
        const actor = event.actor;
        if (!isAllowedActor(actor, row.who_can_ask_mode, readList(row.allowed_actor_ids_json)))
          return { _tag: "ignored", reason: "actor_not_allowed" };
        const settings = triggers(row);
        const payloadKind = triggerFor(event, settings, bot.name);
        const currentLabelIds = event.data.labelIds;
        const lookupLabels =
          settings.triggerLabel !== null &&
          event.type === "Issue" &&
          !event.data.labels?.length &&
          currentLabelIds?.some(
            (id) =>
              event.action === "create" ||
              (event.action === "update" &&
                event.updatedFrom?.labelIds !== undefined &&
                !event.updatedFrom.labelIds?.includes(id)),
          );
        if (!payloadKind && !lookupLabels) return { _tag: "ignored", reason: "no_trigger" };
        if (
          event.type === "Comment" &&
          event.data.id &&
          (yield* sql`SELECT 1 FROM bot_linear_deliveries
        WHERE reply_comment_id = ${event.data.id} LIMIT 1`.pipe(Effect.mapError(storageError)))
            .length > 0
        )
          return { _tag: "ignored", reason: "own_reply" };
        const fallback = issueFromEvent(event);
        if (!fallback) return { _tag: "invalid" };
        const deliveryHeader = input.headers["linear-delivery"]?.trim();
        const payloadHash = hashToken(input.rawBody);
        const requestId = deliveryKey(botId, deliveryHeader || payloadHash);
        // The HMAC does not cover Linear-Delivery; changing that header must not defeat deduplication.
        const signedHash = value.signingSecret ? payloadHash : null;
        const candidates =
          yield* sql<Delivery>`SELECT * FROM bot_linear_deliveries WHERE delivery_id = ${requestId}
        UNION SELECT * FROM bot_linear_deliveries WHERE bot_id = ${botId} AND signed_payload_hash = ${signedHash}`.pipe(
            Effect.mapError(storageError),
          );
        const prior = candidates[0];
        const deliveryId = prior?.delivery_id ?? requestId;
        if (
          prior &&
          (prior.run_id !== null ||
            prior.reply_status !== "pending" ||
            prior.issue_id !== fallback.id)
        )
          return { _tag: "ignored", reason: "duplicate" };
        const teamKeys = readList(row.team_keys_json);
        const details =
          lookupLabels ||
          (event.type === "Comment" &&
            (!fallback.identifier ||
              !fallback.title ||
              !fallback.url ||
              (teamKeys.length > 0 && !fallback.teamKey)))
            ? yield* apiKeyFor(value).pipe(
                Effect.flatMap((key) => api.fetchIssue(key, fallback.id)),
                Effect.timeout("1 second"),
                Effect.interruptible,
                Effect.orElseSucceed(() => null),
              )
            : null;
        const kind =
          lookupLabels && details
            ? triggerFor(
                {
                  ...event,
                  data: {
                    ...event.data,
                    labels: details.labels.nodes.filter(({ id }) => currentLabelIds?.includes(id)),
                  },
                },
                settings,
                bot.name,
              )
            : payloadKind;
        if (!kind) return { _tag: "ignored", reason: "no_trigger" };
        if (!matchesTeam(details?.team.key ?? fallback.teamKey, teamKeys))
          return { _tag: "ignored", reason: "team_not_allowed" };
        const [binding] = yield* sql<BotLinearBinding>`${bindingColumns}
        WHERE bot_id = ${botId} AND issue_id = ${fallback.id}`.pipe(Effect.mapError(storageError));
        const identifier = inline(
          details?.identifier ?? fallback.identifier ?? binding?.issueIdentifier ?? fallback.id,
        );
        const title = details?.title ?? fallback.title ?? binding?.issueTitle ?? null;
        const url = linearIssueUrl(details?.url) ?? fallback.url ?? binding?.issueUrl ?? null;
        const actorId = actor?.id?.trim() || null;
        const actorName = actor?.name?.trim() ? inline(actor.name) : null;
        const boundId = prior?.thread_id ?? binding?.threadId;
        const existing =
          boundId === undefined
            ? null
            : yield* projection.findThread(boundId).pipe(Effect.mapError(storageError));
        const live =
          existing &&
          existing.botId === botId &&
          existing.deletedAt === null &&
          existing.archivedAt === null;
        if (prior && !live) return { _tag: "ignored", reason: "thread_unavailable" };
        const thread = live
          ? existing
          : yield* bots
              .createThread({
                botId,
                title: inline(title ? `${identifier}: ${title}` : identifier, 160),
              })
              .pipe(
                Effect.provideContext(launchContext),
                Effect.flatMap(({ threadId }) => projection.findThread(threadId)),
                Effect.mapError(
                  () =>
                    new BotLinearError({
                      message: "Could not open the Linear issue's Bot thread.",
                    }),
                ),
              );
        if (!thread)
          return yield* new BotLinearError({
            message: "The Linear issue's Bot thread is unavailable.",
          });
        const updatedAt = yield* now;
        const threadId = thread.id;
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              yield* sql`INSERT OR IGNORE INTO bot_linear_deliveries (
          delivery_id, bot_id, issue_id, issue_identifier, issue_url, trigger_kind, actor_id, actor_name,
          thread_id, reply_status, signed_payload_hash, created_at, updated_at
        ) VALUES (${deliveryId}, ${botId}, ${fallback.id}, ${identifier}, ${url}, ${kind},
          ${actorId}, ${actorName}, ${threadId}, 'pending', ${signedHash}, ${updatedAt}, ${updatedAt})`;
              yield* sql`INSERT INTO bot_linear_bindings (
          bot_id, issue_id, issue_identifier, issue_title, issue_url, thread_id, last_actor_id, last_actor_name,
          created_at, updated_at
        ) VALUES (${botId}, ${fallback.id}, ${identifier}, ${title}, ${url}, ${threadId}, ${actorId},
          ${actorName}, ${updatedAt}, ${updatedAt})
        ON CONFLICT (bot_id, issue_id) DO UPDATE SET
          issue_identifier = excluded.issue_identifier, issue_title = excluded.issue_title, issue_url = excluded.issue_url,
          thread_id = excluded.thread_id, last_actor_id = excluded.last_actor_id,
          last_actor_name = excluded.last_actor_name, updated_at = excluded.updated_at`;
            }),
          )
          .pipe(Effect.mapError(storageError));
        const content =
          event.type === "Comment"
            ? (event.data.body ?? "")
            : (details?.description ?? fallback.description ?? "");
        const subject = title ? `${identifier}: ${inline(title)}` : identifier;
        const text = `[Linear ${kind} · ${subject}]\nURL: ${url ?? "Unavailable"}\nTriggered by: ${actorName ?? "Unknown"}\n\n${content.slice(0, 32_000)}`;
        const sent = yield* threads
          .sendToThread({
            projectId: thread.projectId,
            threadId,
            commandId: CommandId.make("linear:" + deliveryId),
            messageId: messageId(deliveryId),
            text,
            attachments: [],
            mode: "queue",
            createdBy: "user",
            creationSource: "server",
          })
          .pipe(Effect.result);
        if (Result.isFailure(sent)) {
          const message = "Could not send the Linear event to the Bot thread.";
          yield* sql`UPDATE bot_linear_channels SET last_error = ${message} WHERE bot_id = ${botId}`.pipe(
            Effect.mapError(storageError),
          );
          return yield* new BotLinearError({ message });
        }
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              yield* sql`UPDATE bot_linear_deliveries SET run_id = ${sent.success.run.id}, updated_at = ${updatedAt}
          WHERE delivery_id = ${deliveryId}`;
              yield* sql`UPDATE bot_linear_channels SET last_event_at = ${updatedAt}, last_error = NULL WHERE bot_id = ${botId}`;
            }),
          )
          .pipe(Effect.mapError(storageError));
        return { _tag: "accepted" };
      }).pipe(Effect.uninterruptible),
    );
  });

  const finish = Effect.fn("LinearBotService.finish")(function* (
    delivery: Delivery,
    status: Delivery["reply_status"],
    commentId: string | null,
    error: string | null = null,
  ) {
    yield* sql`UPDATE bot_linear_deliveries SET reply_status = ${status}, reply_comment_id = ${commentId},
      error = ${error}, updated_at = ${yield* now} WHERE delivery_id = ${delivery.delivery_id}`;
    if (error !== null)
      yield* sql`UPDATE bot_linear_channels SET last_error = ${error} WHERE bot_id = ${delivery.bot_id}`;
  }, Effect.mapError(storageError));

  const post = Effect.fn("LinearBotService.post")(function* (
    row: Channel,
    target: Delivery,
    botName: string,
    text: string,
  ) {
    const value = yield* readSecrets(row.bot_id);
    const key = yield* apiKeyFor(value);
    const viewerId =
      row.viewer_id ??
      (target.actor_name && target.actor_id
        ? yield* api.testConnection(key).pipe(
            Effect.map((identity) => identity.viewerId),
            Effect.orElseSucceed(() => null),
          )
        : null);
    const attribution =
      target.actor_name &&
      target.actor_id &&
      viewerId &&
      target.actor_id.toLowerCase() !== viewerId.toLowerCase()
        ? `\n\n_(asked by ${markdownName(target.actor_name)} via ${markdownName(botName)})_`
        : "";
    return yield* api
      .createComment(key, target.issue_id, text + attribution)
      .pipe(Effect.mapError((error) => new BotLinearError({ message: error.message })));
  });

  const handleRunTerminal = Effect.fn("LinearBotService.handleRunTerminal")(function* (run: Run) {
    if (
      run.status !== "completed" &&
      run.status !== "failed" &&
      run.status !== "cancelled" &&
      run.status !== "interrupted" &&
      run.status !== "rolled_back"
    )
      return;
    const candidates = yield* sql<Key>`SELECT DISTINCT bot_id AS botId FROM bot_linear_deliveries
      WHERE thread_id = ${run.threadId} AND (run_id = ${run.id} OR run_id IS NULL) AND reply_status = 'pending'`.pipe(
      Effect.mapError(storageError),
    );
    for (const { botId } of candidates) {
      yield* replyLock.withLock(
        botId,
        Effect.gen(function* () {
          // Fast terminal events can precede the ingress transaction that saves run_id.
          const deliveries = yield* lock.withLock(
            botId,
            sql<Delivery>`SELECT * FROM bot_linear_deliveries
          WHERE thread_id = ${run.threadId} AND run_id = ${run.id} AND bot_id = ${botId}
          AND reply_status = 'pending'`.pipe(Effect.mapError(storageError)),
          );
          if (deliveries.length === 0) return;
          const row = yield* readChannel(botId);
          const bot = yield* bots.findSummary(botId).pipe(Effect.mapError(storageError));
          const eligible =
            denied === undefined &&
            row?.enabled === 1 &&
            bot &&
            bot.enabled !== false &&
            bot.archivedAt === null &&
            (run.status === "completed" || run.status === "failed");
          const { messages } = eligible
            ? yield* projection
                .getThreadRecords(run.threadId, ["messages"], {
                  messageRoles: ["assistant"],
                  messageRunIds: [run.id],
                })
                .pipe(Effect.mapError(storageError))
            : { messages: [] };
          const text = messages.at(-1)?.text.trim() ?? "";
          for (const delivery of deliveries) {
            if (!eligible || text === "NO_REPLY" || (!text && run.status === "completed")) {
              yield* finish(delivery, "suppressed", null);
              continue;
            }
            const sent = yield* post(
              row,
              delivery,
              bot.name,
              text || "The Bot could not complete this request.",
            ).pipe(Effect.result);
            if (Result.isSuccess(sent)) yield* finish(delivery, "replied", sent.success.commentId);
            else yield* finish(delivery, "failed", null, sent.failure.message);
          }
        }).pipe(Effect.uninterruptible),
      );
    }
  });

  const recoverReplies = Effect.fn("LinearBotService.recoverReplies")(function* () {
    const pending =
      yield* sql<Delivery>`SELECT * FROM bot_linear_deliveries WHERE reply_status = 'pending'`.pipe(
        Effect.mapError(storageError),
      );
    for (const delivery of pending) {
      const { delivery_id: id, bot_id: botId, thread_id: threadId } = delivery;
      const runId = yield* lock.withLock(
        botId,
        Effect.gen(function* () {
          if (delivery.run_id !== null) return delivery.run_id;
          const records = yield* projection
            .getThreadRecords(threadId, ["messages"], {
              messageIds: [messageId(id)],
            })
            .pipe(Effect.orElseSucceed(() => undefined));
          const recovered = records?.messages[0]?.runId;
          if (recovered == null) return undefined;
          yield* sql`UPDATE bot_linear_deliveries SET run_id = ${recovered} WHERE delivery_id = ${id} AND run_id IS NULL`.pipe(
            Effect.mapError(storageError),
          );
          return recovered;
        }),
      );
      if (runId === undefined) continue;
      const run = yield* projection
        .getRun(threadId, runId)
        .pipe(Effect.orElseSucceed(() => undefined));
      if (run)
        yield* handleRunTerminal(run).pipe(
          Effect.catch(() => Effect.logWarning("Could not recover a Linear Bot reply.")),
        );
    }
  });

  const replyFromThread = Effect.fn("LinearBotService.replyFromThread")(function* ({
    threadId,
    message,
  }: ExplicitReply) {
    yield* requirePolicy;
    const thread = yield* projection.findThread(threadId).pipe(Effect.mapError(storageError));
    const botId = thread?.botId;
    if (!botId || thread.deletedAt !== null || thread.archivedAt !== null)
      return yield* noBinding();
    return yield* replyLock.withLock(
      botId,
      Effect.gen(function* () {
        const { row, bot, target, pending } = yield* lock.withLock(
          botId,
          Effect.gen(function* () {
            const row = yield* requireChannel(botId);
            const bot = yield* bots.findSummary(botId).pipe(Effect.mapError(storageError));
            if (row.enabled !== 1 || !bot || bot.enabled === false || bot.archivedAt !== null)
              return yield* new BotLinearError({
                message: "The Linear channel or its Bot is disabled.",
              });
            const [binding] = yield* sql<BotLinearBinding>`${bindingColumns}
          WHERE bot_id = ${botId} AND thread_id = ${threadId}`.pipe(Effect.mapError(storageError));
            if (!binding) return yield* noBinding();
            const { runs } = yield* projection
              .getThreadRecords(threadId, ["runs"], {
                runStatuses: ThreadManagement.ACTIVE_RUN_STATUSES,
              })
              .pipe(Effect.mapError(storageError));
            const run = runs.at(-1);
            const pending =
              run === undefined
                ? undefined
                : (yield* sql<Delivery>`SELECT * FROM bot_linear_deliveries
          WHERE bot_id = ${botId} AND thread_id = ${threadId} AND issue_id = ${binding.issueId}
          AND run_id = ${run.id} AND reply_status = 'pending' LIMIT 1`.pipe(
                    Effect.mapError(storageError),
                  ))[0];
            const target =
              pending ??
              (yield* sql<Delivery>`SELECT * FROM bot_linear_deliveries
          WHERE bot_id = ${botId} AND issue_id = ${binding.issueId} AND thread_id = ${threadId}
          ORDER BY created_at DESC LIMIT 1`.pipe(Effect.mapError(storageError)))[0];
            if (!target) return yield* noBinding();
            return { row, bot, target, pending };
          }),
        );
        const sent = yield* post(row, target, bot.name, message).pipe(Effect.result);
        if (Result.isFailure(sent)) {
          // A timed-out write may already be visible in Linear; don't retry it via auto-reply.
          if (pending) yield* finish(pending, "failed", null, sent.failure.message);
          return yield* sent.failure;
        }
        const { commentId } = sent.success;
        if (pending) yield* finish(pending, "replied", commentId);
        else {
          const at = yield* now;
          yield* sql`INSERT INTO bot_linear_deliveries (
          delivery_id, bot_id, issue_id, issue_identifier, issue_url, trigger_kind, actor_id, actor_name,
          thread_id, reply_status, reply_comment_id, created_at, updated_at
        ) VALUES (${yield* randomUuidV4}, ${botId}, ${target.issue_id}, ${target.issue_identifier}, ${target.issue_url},
          ${target.trigger_kind}, ${target.actor_id}, ${target.actor_name}, ${threadId},
          'replied', ${commentId}, ${at}, ${at})`.pipe(Effect.mapError(storageError));
        }
        return { commentId, issueIdentifier: target.issue_identifier };
      }).pipe(Effect.uninterruptible),
    );
  });

  return LinearBotService.of({
    get,
    upsert,
    remove,
    rotateWebhookToken,
    testConnection,
    listBindings,
    handleWebhook,
    handleRunTerminal,
    recoverReplies,
    replyFromThread,
  });
});

export const layer = Layer.effect(LinearBotService, make);

export const layerReplies = Layer.effectDiscard(
  Effect.gen(function* () {
    const linear = yield* LinearBotService;
    const sink = yield* EventSink.EventSinkV2;
    const afterSequence = yield* sink.latestSequence();
    yield* linear.recoverReplies().pipe(
      Effect.catch(() => Effect.logWarning("Could not recover pending Linear Bot replies.")),
      Effect.andThen(
        sink
          .stream({ eventType: "run.updated", afterSequence })
          .pipe(
            Stream.runForEach(({ event }) =>
              event.type === "run.updated"
                ? linear
                    .handleRunTerminal(event.payload)
                    .pipe(
                      Effect.catch(() => Effect.logWarning("Could not settle a Linear Bot reply.")),
                    )
                : Effect.void,
            ),
          ),
      ),
      Effect.catch(() => Effect.logWarning("Linear Bot reply worker stopped.")),
      Effect.forkScoped,
    );
  }),
);
