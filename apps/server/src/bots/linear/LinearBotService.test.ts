// @effect-diagnostics-next-line nodeBuiltinImport:off -- Sign exact payload bytes as Linear does.
import * as NodeCrypto from "node:crypto";
import { assert, it } from "@effect/vitest";
import * as EffectNodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { BotId, ProjectId, RunId, ThreadId } from "@t3tools/contracts";
import * as IssueTrackerHost from "@t3tools/source-control-core/server/IssueTrackerHost";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import * as ProjectionStore from "../../orchestration-v2/ProjectionStore.ts";
import * as ThreadLaunch from "../../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as IssueTrackerBindings from "../../persistence/IssueTrackerBindings.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";
import * as ManagedPolicy from "../../policy/ManagedPolicy.ts";
import * as ManagedProjectFolders from "../../project/ManagedProjectFolders.ts";
import * as ProviderRegistry from "../../provider/ProviderRegistry.ts";
import { ScheduledTaskWebhookOrigin } from "../../scheduledTasks/ScheduledTaskService.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as BotService from "../BotService.ts";
import * as Linear from "./LinearBotService.ts";
import * as Api from "./linearClient.ts";

const botId = BotId.make("bot");
const projectId = ProjectId.make("project");
const viewer = {
  viewerId: "author",
  viewerName: "Author",
  viewerEmail: "author@example.com",
  orgName: "Acme",
};
const issue = {
  id: "issue-1",
  identifier: "ENG-17",
  title: "Fix the test",
  description: null,
  team: { key: "ENG", name: "Engineering" },
  url: "https://linear.app/acme/issue/ENG-17",
  labels: { nodes: [{ id: "label-id", name: "bot:scout" }] },
  state: null,
  assignee: null,
};
const comment = (id: string, issueId = issue.id) => ({
  type: "Comment",
  action: "create",
  actor: { id: "alice", name: "Alice" },
  data: { id, issueId, body: "@Scout please check" },
});
const tokenOf = (path: string) => path.split("/").at(-1)!;
const webhook = (token: string, payload: unknown, delivery?: string, signingSecret?: string) => {
  const rawBody = new TextEncoder().encode(JSON.stringify(payload));
  return {
    hookId: Linear.HOOK_PREFIX + botId,
    token,
    rawBody,
    headers: {
      ...(delivery ? { "linear-delivery": delivery } : {}),
      ...(signingSecret
        ? {
            "linear-signature": NodeCrypto.createHmac("sha256", signingSecret)
              .update(rawBody)
              .digest("hex"),
          }
        : {}),
    },
  };
};

const fixture = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO bots (id, name, slug, created_at, updated_at) VALUES (${botId}, 'Scout', 'scout', 'now', 'now')`;
  const secrets = new Map<string, Uint8Array>();
  const titles: Array<string | undefined> = [];
  const sent: Array<{ threadId: ThreadId; text: string; id: RunId }> = [];
  const replies: Array<{ issueId: string; text: string; key: string }> = [];
  const output = new Map<RunId, string>();
  const active = new Map<ThreadId, RunId>();
  const thread = (id: ThreadId) => ({ id, botId, projectId, deletedAt: null, archivedAt: null });
  let enabled = true;
  let archivedAt: string | null = null;
  const service = yield* Linear.LinearBotService.pipe(
    Effect.provide(
      Linear.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.mock(BotService.BotService)({
              findSummary: () =>
                Effect.sync(() => ({ name: "Scout", enabled, archivedAt }) as never),
              createThread: ({ title }) =>
                Effect.sync(() => {
                  titles.push(title);
                  return { threadId: ThreadId.make(`thread-${titles.length}`) } as never;
                }),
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
              get: (name) => Effect.sync(() => Option.fromUndefinedOr(secrets.get(name))),
              set: (name, value) =>
                Effect.sync(() => {
                  secrets.set(name, value);
                }),
              remove: (name) =>
                Effect.sync(() => {
                  secrets.delete(name);
                }),
            }),
            Layer.succeed(IssueTrackerHost.IssueTrackerHost, {
              credentials: { get: () => Effect.succeedSome({ token: "environment", fields: {} }) },
            }),
            Layer.mock(IssueTrackerBindings.IssueTrackerBindingsRepository)({
              listAccounts: Effect.succeed([]),
            }),
            Layer.mock(ProjectionStore.ProjectionStoreV2)({
              findThread: (id) => Effect.succeed(thread(id) as never),
              getRun: (threadId, id) =>
                Effect.succeed({ threadId, id, status: "completed" } as never),
              getThreadRecords: (id, _fields, filter) =>
                Effect.sync(
                  () =>
                    ({
                      thread: thread(id),
                      runs: active.has(id) ? [{ id: active.get(id) }] : [],
                      messages: (filter?.messageRunIds ?? []).flatMap((id) =>
                        output.has(id) ? [{ text: output.get(id) }] : [],
                      ),
                    }) as never,
                ),
            }),
            Layer.mock(ThreadManagement.ThreadManagementService)({
              sendToThread: ({ threadId, text }) =>
                Effect.sync(() => {
                  const id = RunId.make(`run-${sent.length + 1}`);
                  sent.push({ threadId, text, id });
                  active.set(threadId, id);
                  return { run: { id } } as never;
                }),
            }),
            Layer.mock(Api.LinearBotApiClient)({
              testConnection: () => Effect.succeed(viewer),
              fetchIssue: (_key, issueId) => Effect.succeed({ ...issue, id: issueId }),
              createComment: (key, issueId, text) =>
                Effect.sync(() => {
                  replies.push({ issueId, text, key });
                  return { commentId: `reply-${replies.length}`, url: issue.url };
                }),
            }),
          ),
        ),
      ),
    ),
  );
  return {
    service,
    sql,
    secrets,
    titles,
    sent,
    replies,
    output,
    disable: () => {
      enabled = false;
    },
    archive: () => {
      enabled = true;
      archivedAt = "now";
    },
  };
});

it.layer(Layer.merge(NodeServices.layer, EffectNodeCrypto.layer))("LinearBotService", (it) => {
  it.effect(
    "authenticates signed raw events, rejects replays and rotates and redacts the bearer",
    () =>
      Effect.gen(function* () {
        const { service, sent, secrets } = yield* fixture;
        const { config } = yield* service.upsert({
          botId,
          enabled: true,
          apiKey: "override",
          signingSecret: "sign",
        });
        const token = tokenOf(config.webhook.path);
        const now = yield* Clock.currentTimeMillis;
        const event = { ...comment("comment-1"), webhookTimestamp: now };
        assert.equal((yield* service.get({ botId }, false)).config?.webhook.url, null);
        assert.notInclude((yield* service.get({ botId }, false)).config!.webhook.path, token);
        assert.equal(
          (yield* service.handleWebhook(webhook(token, event, "1", "bad")))._tag,
          "rejected_signature",
        );
        assert.equal(
          (yield* service.handleWebhook(
            webhook(token, { ...event, webhookTimestamp: now - 300_001 }, "1", "sign"),
          ))._tag,
          "rejected_signature",
        );
        assert.equal(
          (yield* service.handleWebhook(webhook(token, event, "1", "sign")))._tag,
          "accepted",
        );
        assert.equal(
          (yield* service.handleWebhook(webhook(token, event, "1", "sign")))._tag,
          "ignored",
        );
        assert.equal(
          (yield* service.handleWebhook(webhook(token, event, "replayed-header", "sign")))._tag,
          "ignored",
        );
        assert.lengthOf(sent, 1);
        yield* service.rotateWebhookToken({ botId });
        assert.equal(
          (yield* service.handleWebhook(webhook(token, event, "2", "sign")))._tag,
          "not_found",
        );
        yield* service.remove({ botId });
        assert.equal(secrets.size, 0);
        assert.deepEqual(yield* service.listBindings({ botId }), { bindings: [] });
      }).pipe(Effect.provide(Sqlite.layerMemory)),
  );

  it.effect(
    "reuses an issue thread, attributes comments, and suppresses NO_REPLY and duplicate replies",
    () =>
      Effect.gen(function* () {
        const { service, sent, titles, output, replies } = yield* fixture;
        const { config } = yield* service.upsert({ botId, enabled: true, teamKeys: ["eng"] });
        assert.deepEqual(yield* service.testConnection({ botId }), {
          ok: true,
          ...viewer,
          error: null,
        });
        const deliver = (id: string, issueId?: string) =>
          service.handleWebhook(webhook(tokenOf(config.webhook.path), comment(id, issueId)));
        assert.equal((yield* deliver("first"))._tag, "accepted");
        const first = sent[0]!;
        output.set(first.id, "Solved.");
        yield* service.handleRunTerminal({ ...first, status: "completed" });
        assert.deepEqual(replies, [
          {
            issueId: issue.id,
            text: "Solved.\n\n_(asked by Alice via Scout)_",
            key: "environment",
          },
        ]);
        assert.deepEqual(titles, ["ENG-17: Fix the test"]);
        assert.equal((yield* deliver("reply-1"))._tag, "ignored");
        assert.equal((yield* deliver("no-reply"))._tag, "accepted");
        const second = sent[1]!;
        assert.equal(second.threadId, first.threadId);
        output.set(second.id, "NO_REPLY");
        yield* service.handleRunTerminal({ ...second, status: "completed" });
        assert.lengthOf(replies, 1);
        assert.equal((yield* deliver("explicit", "issue-2"))._tag, "accepted");
        const third = sent[2]!;
        assert.notEqual(third.threadId, first.threadId);
        assert.deepEqual(
          yield* service.replyFromThread({ threadId: third.threadId, message: "Updating." }),
          {
            commentId: "reply-2",
            issueIdentifier: "ENG-17",
          },
        );
        output.set(third.id, "Automatic duplicate");
        yield* service.handleRunTerminal({ ...third, status: "completed" });
        assert.lengthOf(replies, 2);
        assert.lengthOf((yield* service.listBindings({ botId })).bindings, 2);
      }).pipe(Effect.provide(Sqlite.layerMemory)),
  );

  it.effect("does not dispatch from an allowlist miss, disabled Bot, or archived Bot", () =>
    Effect.gen(function* () {
      const { service, disable, archive, sent } = yield* fixture;
      const { config } = yield* service.upsert({
        botId,
        enabled: true,
        whoCanAskMode: "allowlist",
        allowedActorIds: [],
      });
      const request = webhook(tokenOf(config.webhook.path), comment("ignored"));
      assert.equal((yield* service.handleWebhook(request))._tag, "ignored");
      yield* service.upsert({ botId, enabled: true, allowedActorIds: ["ALICE"] });
      disable();
      assert.equal((yield* service.handleWebhook(request))._tag, "ignored");
      archive();
      assert.equal((yield* service.handleWebhook(request))._tag, "ignored");
      assert.lengthOf(sent, 0);
    }).pipe(Effect.provide(Sqlite.layerMemory)),
  );
  it.effect("settles persisted pending replies on recovery without posting them twice", () =>
    Effect.gen(function* () {
      const { service, sent, output, replies } = yield* fixture;
      const { config } = yield* service.upsert({ botId, enabled: true });
      assert.equal(
        (yield* service.handleWebhook(webhook(tokenOf(config.webhook.path), comment("unsettled"))))
          ._tag,
        "accepted",
      );
      output.set(sent[0]!.id, "Recovered.");
      yield* service.recoverReplies();
      yield* service.recoverReplies();
      assert.lengthOf(replies, 1);
      assert.include(replies[0]!.text, "Recovered.");
    }).pipe(Effect.provide(Sqlite.layerMemory)),
  );
  it.effect("resolves a named label when an Issue update only carries label IDs", () =>
    Effect.gen(function* () {
      const { service, sent } = yield* fixture;
      const { config } = yield* service.upsert({
        botId,
        enabled: true,
        triggerLabel: "bot:scout",
        teamKeys: ["eng"],
      });
      const request = webhook(tokenOf(config.webhook.path), {
        type: "Issue",
        action: "update",
        data: { id: issue.id, identifier: issue.identifier, labelIds: ["label-id"] },
        updatedFrom: { labelIds: [] },
      });
      assert.equal((yield* service.handleWebhook(request))._tag, "accepted");
      assert.include(sent[0]!.text, "[Linear label · ENG-17: Fix the test]");
    }).pipe(Effect.provide(Sqlite.layerMemory)),
  );
});
