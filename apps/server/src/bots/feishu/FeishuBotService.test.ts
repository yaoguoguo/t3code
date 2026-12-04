// @effect-diagnostics-next-line nodeBuiltinImport:off -- Generate Feishu-compatible AES-CBC test envelopes.
import * as NodeCrypto from "node:crypto";
import { assert, it } from "@effect/vitest";
import * as PlatformNodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { BotId, ProjectId, RunId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import * as ProjectionStore from "../../orchestration-v2/ProjectionStore.ts";
import * as ThreadLaunch from "../../orchestration-v2/ThreadLaunchService.ts";
import * as ManagedProjectFolders from "../../project/ManagedProjectFolders.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";
import * as ManagedPolicy from "../../policy/ManagedPolicy.ts";
import * as ProviderRegistry from "../../provider/ProviderRegistry.ts";
import { ScheduledTaskWebhookOrigin } from "../../scheduledTasks/ScheduledTaskService.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as BotService from "../BotService.ts";
import * as Feishu from "./FeishuBotService.ts";
import * as FeishuApi from "./feishuClient.ts";
import { hashToken } from "./feishuCrypto.ts";

const botId = BotId.make("bot");
const projectId = ProjectId.make("project");
const primary = ThreadId.make("primary");
const draft = {
  botId,
  domain: "feishu",
  appId: "app",
  appSecret: "app-secret",
  enabled: true,
  dmThreadMode: "primary",
  requireMentionInGroup: true,
} as const;
const request = (token: string, body: string, headers: Record<string, string> = {}) => ({
  hookId: Feishu.HOOK_PREFIX + botId,
  token,
  headers,
  rawBody: new TextEncoder().encode(body),
});
const event = (
  eventId: string,
  {
    messageId = eventId,
    chatId = "dm",
    chatType = "p2p",
    rootId,
    senderType = "user",
    mention,
  }: {
    messageId?: string;
    chatId?: string;
    chatType?: "p2p" | "group";
    rootId?: string;
    senderType?: string;
    mention?: string;
  } = {},
) => ({
  schema: "2.0",
  header: {
    event_id: eventId,
    event_type: "im.message.receive_v1",
    app_id: "app",
    token: "verify-secret",
  },
  event: {
    sender: { sender_type: senderType, sender_id: { open_id: "person" } },
    message: {
      message_id: messageId,
      chat_id: chatId,
      chat_type: chatType,
      root_id: rootId,
      message_type: "text",
      content: '{"text":"hello"}',
      mentions: mention ? [{ id: { open_id: mention } }] : [],
    },
  },
});

const encrypt = (payload: unknown, key: string) => {
  const iv = Buffer.alloc(16, 7);
  const cipher = NodeCrypto.createCipheriv(
    "aes-256-cbc",
    NodeCrypto.createHash("sha256").update(key).digest(),
    iv,
  );
  const body = Buffer.concat([iv, cipher.update(JSON.stringify(payload)), cipher.final()]).toString(
    "base64",
  );
  return JSON.stringify({ encrypt: body });
};
const json = (value: unknown) => JSON.stringify(value);
const tokenOf = (path: string) => path.split("/").at(-1)!;

const fixture = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO bots (id, name, slug, created_at, updated_at) VALUES (${botId}, 'Bot', 'bot', 'now', 'now')`;
  const stored = new Map<string, Uint8Array>();
  const sent: Array<{
    readonly threadId: ThreadId;
    readonly text: string;
    readonly titleSeed: string | undefined;
    readonly id: RunId;
  }> = [];
  const replies: Array<{
    readonly messageId: string;
    readonly text: string;
    readonly replyInThread?: boolean;
  }> = [];
  const output = new Map<RunId, string>();
  const thread = (id: ThreadId) => ({ id, botId, projectId, deletedAt: null, archivedAt: null });
  let newThreads = 0;
  let enabled = true;
  const active = new Map<ThreadId, RunId>();
  const service = yield* Effect.provide(
    Feishu.FeishuBotService,
    Feishu.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.mock(BotService.BotService)({
            get: () =>
              Effect.sync(
                () => ({ bot: { archivedAt: null, primaryThreadId: primary, enabled } }) as never,
              ),
            createThread: () =>
              Effect.sync(() => ({ threadId: ThreadId.make(`thread-${++newThreads}`) }) as never),
          }),
          Layer.mock(ThreadLaunch.ThreadLaunchService)({}),
          Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
            namedProjectsRoot: "/projects",
          }),
          Layer.mock(ProjectStore.ProjectStoreV2)({}),
          Layer.mock(ProviderRegistry.ProviderRegistry)({}),
          ServerSettings.layerTest(),
          ManagedPolicy.layerTest(),
          Layer.succeed(
            ScheduledTaskWebhookOrigin,
            Effect.succeed({ relayHookBaseUrl: "https://relay.example/v1/hooks/test" }),
          ),
          Layer.mock(ServerSecretStore.ServerSecretStore)({
            get: (name) => Effect.sync(() => Option.fromUndefinedOr(stored.get(name))),
            set: (name, bytes) =>
              Effect.sync(() => {
                stored.set(name, bytes);
              }),
            remove: (name) =>
              Effect.sync(() => {
                stored.delete(name);
              }),
          }),
          Layer.mock(ProjectionStore.ProjectionStoreV2)({
            findThread: (threadId) => Effect.succeed(thread(threadId) as never),
            getThreadRecords: (threadId, _fields, filter) =>
              Effect.sync(
                () =>
                  ({
                    thread: thread(threadId),
                    runs: active.has(threadId) ? [{ id: active.get(threadId) }] : [],
                    messages: (filter?.messageRunIds ?? []).flatMap((id) =>
                      output.has(id) ? [{ text: output.get(id) }] : [],
                    ),
                  }) as never,
              ),
          }),
          Layer.mock(ThreadManagement.ThreadManagementService)({
            sendToThread: ({ threadId, text, titleSeed }) =>
              Effect.sync(() => {
                const id = RunId.make(`run-${sent.length}`);
                sent.push({ threadId, text, titleSeed, id });
                return { run: { id } } as never;
              }),
          }),
          Layer.mock(FeishuApi.FeishuApiClient)({
            getBotInfo: () => Effect.succeed({ openId: "self", appName: "Test Bot" }),
            replyMessage: ({ messageId, text, replyInThread }) =>
              messageId === "deleted" || messageId === "deleted-in-topic"
                ? Effect.fail(new FeishuApi.FeishuApiError({ operation: "reply", code: 230110 }))
                : Effect.sync(() => {
                    replies.push({
                      messageId,
                      text,
                      ...(replyInThread === undefined ? {} : { replyInThread }),
                    });
                    return `reply-${replies.length}`;
                  }),
            sendChatMessage: ({ chatId, text }) =>
              Effect.sync(() => {
                replies.push({ messageId: chatId, text });
                return `reply-${replies.length}`;
              }),
          }),
        ),
      ),
    ),
  );
  return {
    service,
    sql,
    stored,
    sent,
    replies,
    output,
    active,
    pause: () => {
      enabled = false;
    },
  };
});

it.layer(Layer.merge(NodeServices.layer, PlatformNodeCrypto.layer))("FeishuBotService", (it) => {
  it.effect("only receives allowlisted senders when the Bot is enabled", () =>
    Effect.gen(function* () {
      const { service, sent, pause } = yield* fixture;
      const { config } = yield* service.upsert({
        ...draft,
        whoCanAskMode: "allowlist",
        allowedSenderOpenIds: ["person"],
      });
      assert.deepEqual((yield* service.upsert(draft)).config.allowedSenderOpenIds, ["person"]);
      const send = (payload: unknown) =>
        service.handleWebhook(request(tokenOf(config.webhook.path), json(payload)));
      const stranger = event("stranger");
      stranger.event.sender.sender_id.open_id = "stranger";
      assert.deepEqual(yield* send(stranger), { _tag: "ignored", reason: "sender_not_allowed" });
      const missing = event("missing");
      assert.deepEqual(
        yield* send({ ...missing, event: { ...missing.event, sender: { sender_type: "user" } } }),
        { _tag: "ignored", reason: "sender_not_allowed" },
      );
      assert.equal((yield* send(event("allowed")))._tag, "accepted");
      pause();
      assert.deepEqual(yield* send(event("paused")), { _tag: "ignored", reason: "bot_disabled" });
      assert.lengthOf(sent, 1);
    }).pipe(Effect.provide(Sqlite.layerMemory)),
  );
  it.effect(
    "authenticates challenges and encrypted events, rotates the bearer, and redacts credentials",
    () =>
      Effect.gen(function* () {
        const { service, sql, sent, stored } = yield* fixture;
        const { config } = yield* service.upsert({
          ...draft,
          encryptKey: "encrypt-secret",
          verificationToken: "verify-secret",
        });
        const token = tokenOf(config.webhook.path);
        assert.include(config.webhook.url, token);
        const read = yield* service.get({ botId }, false);
        assert.notInclude(json(read), token);
        const sqlite = json(yield* sql`SELECT * FROM bot_feishu_channels`);
        for (const secret of [token, "app-secret", "encrypt-secret", "verify-secret"]) {
          assert.notInclude(sqlite, secret);
          if (secret !== token) assert.notInclude(json(config), secret);
        }
        const challenge = {
          type: "url_verification",
          challenge: "challenge",
          token: "verify-secret",
        };
        assert.deepEqual(
          yield* service.handleWebhook(request(token, encrypt(challenge, "encrypt-secret"))),
          { _tag: "challenge", challenge: "challenge" },
        );
        assert.equal(
          (yield* service.handleWebhook(request(token, json(challenge))))._tag,
          "rejected_signature",
        );
        const body = encrypt(event("signed"), "encrypt-secret");
        const headers = {
          "x-lark-request-timestamp": "123",
          "x-lark-request-nonce": "nonce",
          "x-lark-signature": hashToken("123nonceencrypt-secret" + body),
        };
        assert.equal(
          (yield* service.handleWebhook(request(token, body)))._tag,
          "rejected_signature",
        );
        assert.equal(
          (yield* service.handleWebhook(request(token, body + " ", headers)))._tag,
          "rejected_signature",
        );
        assert.equal(
          (yield* service.handleWebhook(request(token, body, headers)))._tag,
          "accepted",
        );
        assert.lengthOf(sent, 1);
        const rotated = yield* service.rotateWebhookToken({ botId });
        assert.notEqual(tokenOf(rotated.config.webhook.path), token);
        assert.equal(
          (yield* service.handleWebhook(request(token, body, headers)))._tag,
          "not_found",
        );
        yield* service.remove({ botId });
        assert.equal(stored.size, 0);
        assert.deepEqual(yield* sql`SELECT * FROM bot_feishu_deliveries`, []);
        assert.deepEqual(yield* service.listBindings({ botId }), { bindings: [] });
      }).pipe(Effect.provide(Sqlite.layerMemory)),
  );

  it.effect("deduplicates inbound messages and binds primary, per-chat, and group threads", () =>
    Effect.gen(function* () {
      const { service, sent } = yield* fixture;
      const { config } = yield* service.upsert({ ...draft, verificationToken: "verify-secret" });
      const token = tokenOf(config.webhook.path);
      const send = (value: unknown) => service.handleWebhook(request(token, json(value)));
      assert.deepEqual(
        yield* send({ type: "url_verification", challenge: "plain", token: "verify-secret" }),
        {
          _tag: "challenge",
          challenge: "plain",
        },
      );
      assert.equal(
        (yield* send({ type: "url_verification", challenge: "plain", token: "wrong" }))._tag,
        "rejected_signature",
      );
      assert.include(yield* service.testConnection({ botId }), {
        ok: true,
        botOpenId: "self",
        botAppName: "Test Bot",
      });
      const first = event("first");
      assert.equal((yield* send(first))._tag, "accepted");
      assert.equal((yield* send(first))._tag, "ignored");
      assert.equal((yield* send(event("retried", { messageId: "first" })))._tag, "ignored");
      assert.equal((yield* send(event("loop", { senderType: "app" })))._tag, "ignored");
      assert.equal((yield* send(event("other-dm", { chatId: "another" })))._tag, "ignored");
      const group = { chatType: "group", chatId: "group", rootId: "topic" } as const;
      assert.equal(
        (yield* send(event("unmentioned", { ...group, mention: "another-bot" })))._tag,
        "ignored",
      );
      assert.equal((yield* send(event("group", { ...group, mention: "self" })))._tag, "accepted");
      assert.equal((yield* send(event("group-2", { ...group, mention: "self" })))._tag, "accepted");
      yield* service.upsert({ ...draft, dmThreadMode: "per_chat" });
      assert.equal((yield* send(event("dm-2", { chatId: "another" })))._tag, "accepted");
      assert.equal((yield* send(event("dm-3", { chatId: "another" })))._tag, "accepted");
      assert.deepEqual(
        sent.map(({ threadId }) => threadId),
        [primary, "thread-1", "thread-1", "thread-2", "thread-2"],
      );
      assert.equal(sent[0]?.text, "[Feishu p2p message]\nhello");
      assert.equal(sent[0]?.titleSeed, "hello");
      assert.equal(sent[1]?.titleSeed, "hello"); // First message in the new group topic.
      assert.equal(sent[3]?.titleSeed, "hello"); // First message in the new per-chat DM.
      yield* service.upsert({ ...draft, enabled: false });
      assert.deepEqual(yield* send(event("disabled")), { _tag: "ignored", reason: "disabled" });
    }).pipe(Effect.provide(Sqlite.layerMemory)),
  );

  it.effect("falls back after a deleted DM but never moves a topic reply into the group", () =>
    Effect.gen(function* () {
      const { service, sent, replies, sql, output } = yield* fixture;
      const { config } = yield* service.upsert(draft);
      const token = tokenOf(config.webhook.path);
      for (const input of [
        event("deleted"),
        event("deleted-in-topic", {
          chatType: "group",
          chatId: "group",
          rootId: "topic",
          mention: "self",
        }),
      ]) {
        yield* service.handleWebhook(request(token, json(input)));
        const run = sent.at(-1)!;
        output.set(run.id, "A private reply.");
        yield* service.handleRunTerminal({
          id: run.id,
          threadId: run.threadId,
          status: "completed",
        });
      }
      assert.deepEqual(replies, [{ messageId: "dm", text: "A private reply." }]);
      assert.deepEqual(
        yield* sql`SELECT reply_status FROM bot_feishu_deliveries ORDER BY external_message_id`,
        [{ reply_status: "replied" }, { reply_status: "failed" }],
      );
    }).pipe(Effect.provide(Sqlite.layerMemory)),
  );

  it.effect("posts one automatic reply unless the run used NO_REPLY or explicitly replied", () =>
    Effect.gen(function* () {
      const { service, sent, replies, sql, output, active } = yield* fixture;
      const { config } = yield* service.upsert(draft);
      const token = tokenOf(config.webhook.path);
      for (const [key, answer] of [
        ["automatic", "Hello"],
        ["silent", " NO_REPLY "],
        ["explicit", "Ignored"],
      ] as const) {
        yield* service.handleWebhook(request(token, json(event(key))));
        const run = sent.at(-1)!;
        output.set(run.id, answer);
        active.set(run.threadId, run.id);
        if (key === "explicit")
          assert.deepEqual(
            yield* service.replyFromThread({
              threadId: run.threadId,
              message: "Posted explicitly",
            }),
            { messageId: "reply-2", externalChatId: "dm" },
          );
        const terminal = { id: run.id, threadId: run.threadId, status: "completed" } as const;
        yield* service.handleRunTerminal(terminal);
        yield* service.handleRunTerminal(terminal);
      }
      assert.deepEqual(replies, [
        { messageId: "automatic", text: "Hello", replyInThread: false },
        { messageId: "explicit", text: "Posted explicitly", replyInThread: false },
      ]);
      assert.deepEqual(
        yield* sql`SELECT external_message_id, reply_status FROM bot_feishu_deliveries ORDER BY external_message_id`,
        [
          { external_message_id: "automatic", reply_status: "replied" },
          { external_message_id: "explicit", reply_status: "replied" },
          { external_message_id: "silent", reply_status: "suppressed" },
        ],
      );
    }).pipe(Effect.provide(Sqlite.layerMemory)),
  );
});
