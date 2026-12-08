import {
  type BotFeishuBinding,
  type BotFeishuConfig,
  BotFeishuError,
  type BotFeishuTestConnectionResult,
  type BotFeishuUpsertInput,
  type BotId,
  CommandId,
  FeishuAllowedSenderOpenIds,
  type FeishuWhoCanAskMode,
  type FeishuDmThreadMode,
  type FeishuDomain,
  type IsoDateTime,
  managedPolicyDeniedMessage,
  MessageId,
  type OrchestrationV2Run,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import { truncate } from "@t3tools/shared/String";
import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";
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
import * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import * as ThreadLaunch from "../../orchestration-v2/ThreadLaunchService.ts";
import * as ManagedProjectFolders from "../../project/ManagedProjectFolders.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as ManagedPolicy from "../../policy/ManagedPolicy.ts";
import * as ProviderRegistry from "../../provider/ProviderRegistry.ts";
import * as ServerSettings from "../../serverSettings.ts";
import {
  ScheduledTaskWebhookOrigin,
  WEBHOOK_ROUTE_PREFIX,
} from "../../scheduledTasks/ScheduledTaskService.ts";
import * as BotService from "../BotService.ts";
import * as FeishuApi from "./feishuClient.ts";
import { constantTimeEqual, decrypt, hashToken, verifySignature } from "./feishuCrypto.ts";
import {
  Encrypted,
  isAllowedSender,
  parseEvent,
  parseJson,
  shouldReceive,
} from "./feishuEvents.ts";
import { secretName } from "./feishuStorage.ts";

export const HOOK_PREFIX = "bot-feishu:";

type Key = { readonly botId: BotId };
type WebhookRequest = {
  readonly hookId: string;
  readonly token: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly rawBody: Uint8Array;
};
type WebhookResult =
  | { readonly _tag: "challenge"; readonly challenge: string }
  | { readonly _tag: "ignored"; readonly reason: string }
  | {
      readonly _tag:
        | "accepted"
        | "not_found"
        | "invalid"
        | "rejected_signature"
        | "blocked_by_policy";
    };

export class FeishuBotService extends Context.Service<
  FeishuBotService,
  {
    readonly get: (
      input: Key,
      revealWebhook: boolean,
    ) => Effect.Effect<{ readonly config: BotFeishuConfig | null }, BotFeishuError>;
    readonly upsert: (
      input: BotFeishuUpsertInput,
    ) => Effect.Effect<{ readonly config: BotFeishuConfig }, BotFeishuError>;
    readonly remove: (input: Key) => Effect.Effect<Key, BotFeishuError>;
    readonly rotateWebhookToken: (
      input: Key,
    ) => Effect.Effect<{ readonly config: BotFeishuConfig }, BotFeishuError>;
    readonly testConnection: (
      input: Key,
    ) => Effect.Effect<typeof BotFeishuTestConnectionResult.Type, BotFeishuError>;
    readonly listBindings: (
      input: Key,
    ) => Effect.Effect<{ readonly bindings: ReadonlyArray<BotFeishuBinding> }, BotFeishuError>;
    readonly handleWebhook: (input: WebhookRequest) => Effect.Effect<WebhookResult, BotFeishuError>;
    readonly handleRunTerminal: (
      run: Pick<OrchestrationV2Run, "id" | "threadId" | "status">,
    ) => Effect.Effect<void, BotFeishuError>;
    readonly replyFromThread: (input: {
      readonly threadId: ThreadId;
      readonly message: string;
    }) => Effect.Effect<
      { readonly messageId: string; readonly externalChatId: string },
      BotFeishuError
    >;
  }
>()("t3/bots/feishu/FeishuBotService") {}

type ChannelRow = {
  readonly bot_id: BotId;
  readonly enabled: number;
  readonly domain: FeishuDomain;
  readonly app_id: string;
  readonly hook_id: string;
  readonly hook_token_hash: string;
  readonly require_mention_in_group: number;
  readonly dm_thread_mode: FeishuDmThreadMode;
  readonly who_can_ask_mode: FeishuWhoCanAskMode;
  readonly allowed_sender_open_ids_json: string | null;
  readonly bot_open_id: string | null;
  readonly bot_app_name: string | null;
  readonly last_event_at: IsoDateTime | null;
  readonly last_error: string | null;
  readonly created_at: IsoDateTime;
  readonly updated_at: IsoDateTime;
};

type DeliveryRow = {
  readonly event_id: string;
  readonly bot_id: BotId;
  readonly external_chat_id: string;
  readonly external_root_id: string;
  readonly external_message_id: string;
  readonly thread_id: ThreadId;
  readonly run_id: RunId | null;
  readonly reply_status: "pending" | "replied" | "suppressed" | "failed";
};

const Secrets = Schema.Struct({
  appSecret: Schema.String,
  encryptKey: Schema.optionalKey(Schema.String),
  verificationToken: Schema.optionalKey(Schema.String),
  webhookToken: Schema.String,
});
type Secrets = typeof Secrets.Type;
const decodeSecrets = Schema.decodeUnknownOption(Secrets);
const encodeSecrets = Schema.encodeEffect(Schema.fromJsonString(Secrets));
const decodeEncrypted = Schema.decodeUnknownOption(Encrypted);
const decodeAllowedSenders = Schema.decodeUnknownOption(
  Schema.fromJsonString(FeishuAllowedSenderOpenIds),
);
const encodeAllowedSenders = Schema.encodeEffect(Schema.fromJsonString(FeishuAllowedSenderOpenIds));
const allowedSenders = (row: ChannelRow) =>
  Option.getOrElse(decodeAllowedSenders(row.allowed_sender_open_ids_json), () => []);
const eventKey = (botId: BotId, eventId: string) => hashToken(JSON.stringify([botId, eventId]));

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const bots = yield* BotService.BotService;
  const projection = yield* ProjectionStore.ProjectionStoreV2;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const launch = yield* ThreadLaunch.ThreadLaunchService;
  const managedFolders = yield* ManagedProjectFolders.ManagedProjectFolders;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const settings = yield* ServerSettings.ServerSettingsService;
  const api = yield* FeishuApi.FeishuApiClient;
  const policy = yield* ManagedPolicy.ManagedPolicy;
  const origin = yield* ScheduledTaskWebhookOrigin;
  const random = yield* SecureRandom.SecureRandom;
  const lock = yield* KeyedLock.make<BotId>();
  const replies = yield* KeyedLock.make<BotId>();
  const now = DateTime.now.pipe(Effect.map(DateTime.formatIso));
  const organization = ManagedPolicy.deniedBy(policy, "webhookTasks");
  const denied =
    organization === undefined
      ? undefined
      : managedPolicyDeniedMessage(organization, "webhook channels");
  const storageError = () =>
    new BotFeishuError({ message: "Could not access Feishu channel storage." });
  const newToken = random.randomBytes(32).pipe(
    Effect.map((bytes) => Buffer.from(bytes).toString("base64url")),
    Effect.mapError(() => new BotFeishuError({ message: "Could not generate a webhook token." })),
  );
  const requirePolicy =
    denied === undefined ? Effect.void : Effect.fail(new BotFeishuError({ message: denied }));

  const readChannel = Effect.fn("FeishuBotService.readChannel")(function* (botId: BotId) {
    const rows = yield* sql<ChannelRow>`SELECT * FROM bot_feishu_channels WHERE bot_id = ${botId}`;
    return rows[0];
  }, Effect.mapError(storageError));

  const requireChannel = Effect.fn("FeishuBotService.requireChannel")(function* (botId: BotId) {
    const row = yield* readChannel(botId);
    if (!row) return yield* new BotFeishuError({ message: "This Bot has no Feishu channel." });
    return row;
  });

  const readSecrets = Effect.fn("FeishuBotService.readSecrets")(function* (botId: BotId) {
    const value = yield* secrets.get(secretName(botId));
    if (Option.isNone(value)) return undefined;
    const decoded = decodeSecrets(parseJson(new TextDecoder().decode(value.value)));
    if (Option.isNone(decoded)) return yield* storageError();
    return decoded.value;
  }, Effect.mapError(storageError));

  const writeSecrets = Effect.fn("FeishuBotService.writeSecrets")(function* (
    botId: BotId,
    value: Secrets,
  ) {
    yield* secrets.set(secretName(botId), new TextEncoder().encode(yield* encodeSecrets(value)));
  }, Effect.mapError(storageError));

  const config = Effect.fn("FeishuBotService.config")(function* (
    row: ChannelRow,
    value: Secrets | undefined,
    revealWebhook: boolean,
  ): Effect.fn.Return<BotFeishuConfig> {
    const base = yield* origin;
    const token =
      revealWebhook &&
      value &&
      constantTimeEqual(hashToken(value.webhookToken), row.hook_token_hash)
        ? value.webhookToken
        : undefined;
    const hook = encodeURIComponent(row.hook_id);
    const path = `${WEBHOOK_ROUTE_PREFIX}/${hook}`;
    return {
      botId: row.bot_id,
      enabled: row.enabled === 1,
      domain: row.domain,
      appId: row.app_id,
      hasAppSecret: Boolean(value?.appSecret),
      hasEncryptKey: Boolean(value?.encryptKey),
      hasVerificationToken: Boolean(value?.verificationToken),
      requireMentionInGroup: row.require_mention_in_group === 1,
      dmThreadMode: row.dm_thread_mode,
      whoCanAskMode: row.who_can_ask_mode,
      allowedSenderOpenIds: allowedSenders(row),
      botOpenId: row.bot_open_id,
      botAppName: row.bot_app_name,
      webhook: {
        path: token ? `${path}/${token}` : path,
        url: token && base.relayHookBaseUrl ? `${base.relayHookBaseUrl}/${hook}/${token}` : null,
      },
      lastEventAt: row.last_event_at,
      lastError: row.last_error,
      ...(denied === undefined ? {} : { blockedByPolicy: denied }),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  });

  const get = Effect.fn("FeishuBotService.get")(function* ({ botId }: Key, revealWebhook: boolean) {
    return yield* lock.withLock(
      botId,
      Effect.gen(function* () {
        const row = yield* readChannel(botId);
        return {
          config: row ? yield* config(row, yield* readSecrets(botId), revealWebhook) : null,
        };
      }),
    );
  });

  const upsert = Effect.fn("FeishuBotService.upsert")(function* (input: BotFeishuUpsertInput) {
    yield* requirePolicy;
    const { botId } = input;
    return yield* replies.withLock(
      botId,
      lock.withLock(
        botId,
        Effect.gen(function* () {
          yield* bots
            .get({ botId })
            .pipe(Effect.mapError((error) => new BotFeishuError({ message: error.message })));
          const previous = yield* readChannel(botId);
          const whoCanAskMode = input.whoCanAskMode ?? previous?.who_can_ask_mode ?? "everyone";
          const senderIdsJson =
            input.allowedSenderOpenIds === undefined
              ? (previous?.allowed_sender_open_ids_json ?? null)
              : yield* encodeAllowedSenders([...new Set(input.allowedSenderOpenIds)]).pipe(
                  Effect.mapError(storageError),
                );
          const old = yield* readSecrets(botId);
          const identityChanged =
            previous !== undefined &&
            (previous.app_id !== input.appId || previous.domain !== input.domain);
          const appSecret = input.appSecret ?? (identityChanged ? undefined : old?.appSecret);
          if (!appSecret)
            return yield* new BotFeishuError({ message: "An App Secret is required." });
          const encryptKey = input.clearEncryptKey
            ? undefined
            : (input.encryptKey ?? (identityChanged ? undefined : old?.encryptKey));
          const verificationToken = input.clearVerificationToken
            ? undefined
            : (input.verificationToken ?? (identityChanged ? undefined : old?.verificationToken));
          const value = {
            appSecret,
            ...(encryptKey === undefined ? {} : { encryptKey }),
            ...(verificationToken === undefined ? {} : { verificationToken }),
            webhookToken: identityChanged || old === undefined ? yield* newToken : old.webhookToken,
          };
          const updatedAt = yield* now;
          yield* writeSecrets(botId, value);
          yield* sql
            .withTransaction(
              Effect.gen(function* () {
                if (identityChanged)
                  yield* sql`DELETE FROM bot_feishu_channels WHERE bot_id = ${botId}`;
                yield* sql`
          INSERT INTO bot_feishu_channels (
            bot_id, enabled, domain, app_id, hook_id, hook_token_hash, require_mention_in_group,
            dm_thread_mode, created_at, updated_at, who_can_ask_mode, allowed_sender_open_ids_json
          ) VALUES (${botId}, ${input.enabled ? 1 : 0}, ${input.domain}, ${input.appId},
            ${HOOK_PREFIX + botId}, ${hashToken(value.webhookToken)}, ${input.requireMentionInGroup ? 1 : 0},
            ${input.dmThreadMode}, ${updatedAt}, ${updatedAt}, ${whoCanAskMode}, ${senderIdsJson})
          ON CONFLICT (bot_id) DO UPDATE SET enabled = excluded.enabled,
            require_mention_in_group = excluded.require_mention_in_group,
            who_can_ask_mode = excluded.who_can_ask_mode,
            allowed_sender_open_ids_json = excluded.allowed_sender_open_ids_json,
            dm_thread_mode = excluded.dm_thread_mode, updated_at = excluded.updated_at,
            hook_token_hash = excluded.hook_token_hash
        `;
              }),
            )
            .pipe(
              Effect.mapError(storageError),
              Effect.onError(() =>
                old
                  ? writeSecrets(botId, old).pipe(Effect.ignore)
                  : secrets.remove(secretName(botId)).pipe(Effect.ignore),
              ),
            );
          return { config: yield* config(yield* requireChannel(botId), value, true) };
        }).pipe(Effect.uninterruptible),
      ),
    );
  });

  const remove = Effect.fn("FeishuBotService.remove")(function* ({ botId }: Key) {
    return yield* replies.withLock(
      botId,
      lock.withLock(
        botId,
        Effect.gen(function* () {
          yield* sql`DELETE FROM bot_feishu_channels WHERE bot_id = ${botId}`;
          yield* secrets.remove(secretName(botId));
          return { botId };
        }).pipe(Effect.mapError(storageError), Effect.uninterruptible),
      ),
    );
  });

  const rotateWebhookToken = Effect.fn("FeishuBotService.rotateWebhookToken")(function* ({
    botId,
  }: Key) {
    yield* requirePolicy;
    return yield* lock.withLock(
      botId,
      Effect.gen(function* () {
        yield* requireChannel(botId);
        const old = yield* readSecrets(botId);
        if (!old) return yield* storageError();
        const value = { ...old, webhookToken: yield* newToken };
        const updatedAt = yield* now;
        yield* writeSecrets(botId, value);
        yield* sql`UPDATE bot_feishu_channels SET hook_token_hash = ${hashToken(value.webhookToken)},
        updated_at = ${updatedAt} WHERE bot_id = ${botId}`.pipe(
          Effect.mapError(storageError),
          Effect.onError(() => writeSecrets(botId, old).pipe(Effect.ignore)),
        );
        return { config: yield* config(yield* requireChannel(botId), value, true) };
      }).pipe(Effect.uninterruptible),
    );
  });

  const testConnection = Effect.fn("FeishuBotService.testConnection")(function* ({ botId }: Key) {
    yield* requirePolicy;
    const row = yield* requireChannel(botId);
    const value = yield* readSecrets(botId);
    if (!value) return yield* storageError();
    const result = yield* api
      .getBotInfo({ domain: row.domain, appId: row.app_id, appSecret: value.appSecret })
      .pipe(Effect.result);
    return yield* lock.withLock(
      botId,
      Effect.gen(function* () {
        const current = yield* requireChannel(botId);
        const currentSecret = yield* readSecrets(botId);
        if (
          current.domain !== row.domain ||
          current.app_id !== row.app_id ||
          currentSecret?.appSecret !== value.appSecret
        ) {
          return yield* new BotFeishuError({
            message: "The Feishu configuration changed while testing it.",
          });
        }
        const openId = Result.isSuccess(result) ? result.success.openId : row.bot_open_id;
        const appName = Result.isSuccess(result) ? result.success.appName : row.bot_app_name;
        const error = Result.isFailure(result) ? result.failure.message : null;
        yield* sql`UPDATE bot_feishu_channels SET bot_open_id = ${openId}, bot_app_name = ${appName},
        last_error = ${error}, updated_at = ${yield* now} WHERE bot_id = ${botId}`.pipe(
          Effect.mapError(storageError),
        );
        return { ok: Result.isSuccess(result), botOpenId: openId, botAppName: appName, error };
      }),
    );
  });

  const listBindings = Effect.fn("FeishuBotService.listBindings")(function* ({ botId }: Key) {
    const bindings =
      yield* sql<BotFeishuBinding>`SELECT bot_id AS botId, external_chat_id AS externalChatId,
      external_root_id AS externalRootId, chat_type AS chatType, thread_id AS threadId,
      last_external_message_id AS lastExternalMessageId, last_sender_open_id AS lastSenderOpenId,
      updated_at AS updatedAt FROM bot_feishu_bindings WHERE bot_id = ${botId}
      ORDER BY updated_at DESC, external_chat_id, external_root_id`;
    return { bindings };
  }, Effect.mapError(storageError));

  const handleWebhook = Effect.fn("FeishuBotService.handleWebhook")(function* (
    input: WebhookRequest,
  ): Effect.fn.Return<WebhookResult, BotFeishuError> {
    if (denied !== undefined) return { _tag: "blocked_by_policy" };
    const rows =
      yield* sql<ChannelRow>`SELECT * FROM bot_feishu_channels WHERE hook_id = ${input.hookId}`.pipe(
        Effect.mapError(storageError),
      );
    const match = rows[0];
    if (!match) return { _tag: "not_found" };
    return yield* lock.withLock(
      match.bot_id,
      Effect.gen(function* (): Effect.fn.Return<WebhookResult, BotFeishuError> {
        const botId = match.bot_id;
        const row = yield* readChannel(botId);
        if (!row || !constantTimeEqual(hashToken(input.token), row.hook_token_hash))
          return { _tag: "not_found" };
        const value = yield* readSecrets(botId);
        if (!value) return { _tag: "not_found" };
        let payload = parseJson(new TextDecoder().decode(input.rawBody));
        const encrypted = decodeEncrypted(payload);
        if (Option.isSome(encrypted)) {
          if (value.encryptKey === undefined) return { _tag: "rejected_signature" };
          const key = value.encryptKey;
          if (
            input.headers["x-lark-signature"] !== undefined &&
            !verifySignature(input.headers, key, input.rawBody)
          )
            return { _tag: "rejected_signature" };
          payload = yield* Effect.try({
            try: () => parseJson(decrypt(encrypted.value.encrypt, key)),
            catch: () => new BotFeishuError({ message: "Invalid Feishu ciphertext." }),
          }).pipe(Effect.orElseSucceed((): unknown => undefined));
        }
        const event = parseEvent(payload);
        if (
          value.encryptKey !== undefined &&
          (Option.isNone(encrypted) ||
            ((event?._tag !== "challenge" || input.headers["x-lark-signature"] !== undefined) &&
              !verifySignature(input.headers, value.encryptKey, input.rawBody)))
        )
          return { _tag: "rejected_signature" };
        if (!event) return { _tag: "invalid" };
        if (
          value.verificationToken !== undefined &&
          !constantTimeEqual(event.token ?? "", value.verificationToken)
        )
          return { _tag: "rejected_signature" };
        if (event._tag === "challenge") return { _tag: "challenge", challenge: event.challenge };
        if (event.appId !== row.app_id) return { _tag: "rejected_signature" };
        if (row.enabled !== 1) return { _tag: "ignored", reason: "disabled" };
        if (event._tag === "unsupported") return { _tag: "ignored", reason: "event_type" };
        if (!shouldReceive(event, row.require_mention_in_group === 1, row.bot_open_id))
          return { _tag: "ignored", reason: "sender_or_mention" };
        if (event.text === "") return { _tag: "ignored", reason: "empty" };
        const { bot } = yield* bots
          .get({ botId })
          .pipe(Effect.mapError((error) => new BotFeishuError({ message: error.message })));
        if (bot.archivedAt !== null) return { _tag: "ignored", reason: "archived" };
        if (bot.enabled === false) return { _tag: "ignored", reason: "bot_disabled" };
        if (!isAllowedSender(event.senderOpenId, row.who_can_ask_mode, allowedSenders(row)))
          return { _tag: "ignored", reason: "sender_not_allowed" };
        // Event IDs are scoped to a channel so two Bots can receive the same event independently.
        const id = eventKey(botId, event.eventId);
        const seen = yield* sql<DeliveryRow>`SELECT * FROM bot_feishu_deliveries
        WHERE event_id = ${id} OR (bot_id = ${botId} AND external_message_id = ${event.messageId})
        LIMIT 1`.pipe(Effect.mapError(storageError));
        const previous = seen[0];
        if (previous && (previous.run_id !== null || previous.reply_status !== "pending"))
          return { _tag: "ignored", reason: "duplicate" };
        const bindings = yield* sql<{
          thread_id: ThreadId;
        }>`SELECT thread_id FROM bot_feishu_bindings
        WHERE bot_id = ${botId} AND external_chat_id = ${event.chatId} AND external_root_id = ${event.rootId}`.pipe(
          Effect.mapError(storageError),
        );
        const isPrimary = event.chatType === "p2p" && row.dm_thread_mode === "primary";
        const boundForChat = bindings[0]?.thread_id;
        const boundThreadId =
          previous?.thread_id ??
          (isPrimary
            ? bot.primaryThreadId
            : event.chatType === "p2p" && boundForChat === bot.primaryThreadId
              ? undefined
              : boundForChat);
        const bound =
          boundThreadId == null
            ? null
            : yield* projection.findThread(boundThreadId).pipe(Effect.mapError(storageError));
        const live =
          bound && bound.deletedAt === null && bound.archivedAt === null && bound.botId === botId;
        if (previous && !live) return { _tag: "ignored", reason: "thread_unavailable" };
        const { threadId } = live
          ? { threadId: bound.id }
          : yield* Effect.gen(function* () {
              return isPrimary
                ? yield* bots.openPrimaryThread({ botId })
                : yield* bots
                    .createThread({ botId })
                    .pipe(Effect.provideService(ThreadManagement.ThreadManagementService, threads));
            }).pipe(
              Effect.provideService(ThreadLaunch.ThreadLaunchService, launch),
              Effect.provideService(ManagedProjectFolders.ManagedProjectFolders, managedFolders),
              Effect.provideService(ProjectStore.ProjectStoreV2, projects),
              Effect.provideService(ProviderRegistry.ProviderRegistry, providers),
              Effect.provideService(ServerSettings.ServerSettingsService, settings),
              Effect.mapError((error) => new BotFeishuError({ message: error.message })),
            );
        if (isPrimary) {
          const other = yield* sql`SELECT 1 FROM bot_feishu_deliveries WHERE thread_id = ${threadId}
          AND external_chat_id <> ${event.chatId} LIMIT 1`.pipe(Effect.mapError(storageError));
          if (other.length > 0) return { _tag: "ignored", reason: "primary_chat_already_linked" };
        }
        const thread = live
          ? bound
          : yield* projection.findThread(threadId).pipe(Effect.mapError(storageError));
        if (!thread)
          return yield* new BotFeishuError({ message: "The Feishu target thread is unavailable." });
        const eventId = previous?.event_id ?? id;
        const updatedAt = yield* now;
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              yield* sql`INSERT OR IGNORE INTO bot_feishu_deliveries
          (event_id, bot_id, external_chat_id, external_root_id, external_message_id, thread_id, reply_status, created_at, updated_at)
          VALUES (${eventId}, ${botId}, ${event.chatId}, ${event.rootId}, ${event.messageId}, ${threadId}, 'pending', ${updatedAt}, ${updatedAt})`;
              yield* sql`INSERT INTO bot_feishu_bindings
          (bot_id, external_chat_id, external_root_id, chat_type, thread_id, last_external_message_id, last_sender_open_id, created_at, updated_at)
          VALUES (${botId}, ${event.chatId}, ${event.rootId}, ${event.chatType}, ${threadId}, ${event.messageId}, ${event.senderOpenId}, ${updatedAt}, ${updatedAt})
          ON CONFLICT (bot_id, external_chat_id, external_root_id) DO UPDATE SET
            thread_id = excluded.thread_id, last_external_message_id = excluded.last_external_message_id,
            last_sender_open_id = excluded.last_sender_open_id, updated_at = excluded.updated_at`;
            }),
          )
          .pipe(Effect.mapError(storageError));
        const sent = yield* threads
          .sendToThread({
            projectId: thread.projectId,
            threadId,
            commandId: CommandId.make(`feishu:${eventId}`),
            messageId: MessageId.make(`feishu:${eventId}`),
            text: `[Feishu ${event.chatType} message]\n${event.text.slice(0, 32_000)}`,
            titleSeed: truncate(event.text.replace(/\s+/g, " "), 80),
            attachments: [],
            mode: "queue",
            createdBy: "user",
            creationSource: "server",
          })
          .pipe(Effect.result);
        if (Result.isFailure(sent)) {
          const message = "Could not send the Feishu event to the Bot thread.";
          yield* sql`UPDATE bot_feishu_channels SET last_error = ${message} WHERE bot_id = ${botId}`.pipe(
            Effect.mapError(storageError),
          );
          return yield* new BotFeishuError({ message });
        }
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              yield* sql`UPDATE bot_feishu_deliveries SET run_id = ${sent.success.run.id}, updated_at = ${updatedAt}
          WHERE event_id = ${eventId}`;
              yield* sql`UPDATE bot_feishu_channels SET last_event_at = ${updatedAt}, last_error = NULL
          WHERE bot_id = ${botId}`;
            }),
          )
          .pipe(Effect.mapError(storageError));
        return { _tag: "accepted" };
      }).pipe(Effect.uninterruptible),
    );
  });

  const send = Effect.fn("FeishuBotService.send")(function* (
    row: ChannelRow,
    target: { readonly chatId: string; readonly rootId: string; readonly messageId: string | null },
    text: string,
    deliveryKey: string,
  ) {
    const value = yield* readSecrets(row.bot_id);
    if (!value) return yield* storageError();
    const input = {
      domain: row.domain,
      appId: row.app_id,
      appSecret: value.appSecret,
      text,
      deliveryKey,
    };
    const sendToChat = api.sendChatMessage({ ...input, chatId: target.chatId });
    if (target.messageId === null) return yield* sendToChat;
    return yield* api
      .replyMessage({ ...input, messageId: target.messageId, replyInThread: target.rootId !== "" })
      .pipe(
        Effect.catchIf(
          (error) => target.rootId === "" && error.code === 230110 && error.partial !== true,
          () => sendToChat,
        ),
      );
  });

  const finish = Effect.fn("FeishuBotService.finish")(function* (
    delivery: DeliveryRow,
    status: DeliveryRow["reply_status"],
    messageId: string | null,
    error: string | null = null,
  ) {
    yield* sql`UPDATE bot_feishu_deliveries SET reply_status = ${status}, reply_message_id = ${messageId},
      error = ${error}, updated_at = ${yield* now} WHERE event_id = ${delivery.event_id}`;
  }, Effect.mapError(storageError));

  const handleRunTerminal = Effect.fn("FeishuBotService.handleRunTerminal")(function* (
    run: Pick<OrchestrationV2Run, "id" | "threadId" | "status">,
  ) {
    if (
      run.status !== "completed" &&
      run.status !== "failed" &&
      run.status !== "cancelled" &&
      run.status !== "interrupted" &&
      run.status !== "rolled_back"
    )
      return;
    const candidates = yield* sql<{
      bot_id: BotId;
    }>`SELECT DISTINCT bot_id FROM bot_feishu_deliveries
      WHERE thread_id = ${run.threadId} AND (run_id = ${run.id} OR run_id IS NULL) AND reply_status = 'pending'`.pipe(
      Effect.mapError(storageError),
    );
    for (const { bot_id: botId } of candidates) {
      yield* replies.withLock(
        botId,
        Effect.gen(function* () {
          // A fast provider can finish before the ingress request saves the run ID.
          const deliveries = yield* lock.withLock(
            botId,
            sql<DeliveryRow>`SELECT * FROM bot_feishu_deliveries
              WHERE thread_id = ${run.threadId} AND run_id = ${run.id} AND reply_status = 'pending' AND bot_id = ${botId}`.pipe(
              Effect.mapError(storageError),
            ),
          );
          if (deliveries.length === 0) return;
          const row = yield* readChannel(botId);
          const eligible =
            row?.enabled === 1 &&
            denied === undefined &&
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
            if (!eligible || text === "NO_REPLY" || (text === "" && run.status === "completed")) {
              yield* finish(delivery, "suppressed", null);
              continue;
            }
            const sent = yield* send(
              row,
              {
                chatId: delivery.external_chat_id,
                rootId: delivery.external_root_id,
                messageId: delivery.external_message_id,
              },
              text || "The Bot could not complete this request.",
              delivery.event_id,
            ).pipe(Effect.result);
            if (Result.isSuccess(sent)) yield* finish(delivery, "replied", sent.success);
            else {
              const error = sent.failure.message;
              yield* finish(delivery, "failed", null, error);
              yield* sql`UPDATE bot_feishu_channels SET last_error = ${error} WHERE bot_id = ${botId}`.pipe(
                Effect.mapError(storageError),
              );
            }
          }
        }),
      );
    }
  });

  const replyFromThread = Effect.fn("FeishuBotService.replyFromThread")(function* ({
    threadId,
    message,
  }: {
    readonly threadId: ThreadId;
    readonly message: string;
  }) {
    yield* requirePolicy;
    const { thread } = yield* projection
      .getThreadRecords(threadId, [])
      .pipe(Effect.mapError(storageError));
    const botId = thread.botId;
    if (!botId)
      return yield* new BotFeishuError({ message: "This thread is not linked to a Feishu chat." });
    return yield* replies.withLock(
      botId,
      Effect.gen(function* () {
        yield* lock.withLock(botId, Effect.void);
        const row = yield* requireChannel(botId);
        if (row.enabled !== 1)
          return yield* new BotFeishuError({ message: "The Feishu channel is disabled." });
        const { runs } = yield* projection
          .getThreadRecords(threadId, ["runs"], {
            runStatuses: ThreadManagement.ACTIVE_RUN_STATUSES,
          })
          .pipe(Effect.mapError(storageError));
        const run = runs.at(-1);
        const deliveries =
          run === undefined
            ? []
            : yield* sql<DeliveryRow>`SELECT * FROM bot_feishu_deliveries
        WHERE bot_id = ${botId} AND thread_id = ${threadId} AND run_id = ${run.id}`.pipe(
                Effect.mapError(storageError),
              );
        const delivery = deliveries[0];
        const bindings = delivery
          ? []
          : yield* sql<
              Pick<DeliveryRow, "external_chat_id" | "external_root_id"> & {
                readonly last_external_message_id: string | null;
              }
            >`SELECT external_chat_id, external_root_id, last_external_message_id FROM bot_feishu_bindings
        WHERE bot_id = ${botId} AND thread_id = ${threadId} LIMIT 2`.pipe(
              Effect.mapError(storageError),
            );
        const binding = bindings.length === 1 ? bindings[0] : undefined;
        const target = delivery ?? binding;
        if (!target)
          return yield* new BotFeishuError({
            message: "This thread has no unambiguous Feishu chat.",
          });
        const sent = yield* send(
          row,
          {
            chatId: target.external_chat_id,
            rootId: target.external_root_id,
            messageId: delivery?.external_message_id ?? binding?.last_external_message_id ?? null,
          },
          message,
          yield* randomUuidV4,
        ).pipe(Effect.result);
        if (Result.isFailure(sent)) {
          // A timed-out or partially sent explicit reply may already be visible in Feishu.
          if (delivery?.reply_status === "pending") {
            yield* finish(delivery, "failed", null, sent.failure.message);
          }
          return yield* new BotFeishuError({ message: sent.failure.message });
        }
        const messageId = sent.success;
        if (delivery?.reply_status === "pending") yield* finish(delivery, "replied", messageId);
        return { messageId, externalChatId: target.external_chat_id };
      }).pipe(Effect.uninterruptible),
    );
  });

  return FeishuBotService.of({
    get,
    upsert,
    remove,
    rotateWebhookToken,
    testConnection,
    listBindings,
    handleWebhook,
    handleRunTerminal,
    replyFromThread,
  });
});

export const layer = Layer.effect(FeishuBotService, make);

export const layerReplies = Layer.effectDiscard(
  Effect.gen(function* () {
    const feishu = yield* FeishuBotService;
    const sink = yield* EventSink.EventSinkV2;
    const sql = yield* SqlClient.SqlClient;
    const projection = yield* ProjectionStore.ProjectionStoreV2;
    const afterSequence = yield* sink.latestSequence();
    const handle = (run: Pick<OrchestrationV2Run, "id" | "threadId" | "status">) =>
      feishu
        .handleRunTerminal(run)
        .pipe(Effect.catch(() => Effect.logWarning("Could not settle Feishu delivery.")));
    yield* Effect.gen(function* () {
      const pending = yield* sql<{ thread_id: ThreadId; run_id: RunId }>`
      SELECT DISTINCT thread_id, run_id FROM bot_feishu_deliveries
      WHERE reply_status = 'pending' AND run_id IS NOT NULL`;
      for (const item of pending) {
        const run = yield* projection
          .getRun(item.thread_id, item.run_id)
          .pipe(Effect.orElseSucceed(() => undefined));
        if (run) yield* handle(run);
      }
      yield* sink
        .stream({ eventType: "run.updated", afterSequence })
        .pipe(
          Stream.runForEach(({ event }) =>
            event.type === "run.updated" ? handle(event.payload) : Effect.void,
          ),
        );
    }).pipe(
      Effect.catch(() => Effect.logWarning("Feishu reply worker stopped.")),
      Effect.forkScoped,
    );
  }),
);
