import * as Schema from "effect/Schema";

import { ThreadToolOverrides } from "./agentTools.ts";
import {
  BotId,
  ForwardCompatibleArray,
  IsoDateTime,
  EnvironmentId,
  NodeId,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";
import { OrchestrationV2ShellThreadStatus, OrchestrationV2Subagent } from "./orchestrationV2.ts";
import { ProjectIconOverride, ReceivedProjectIcon } from "./project.ts";
import { ProviderInteractionMode, ProviderRequestKind, RuntimeMode } from "./providerPolicy.ts";

export const BotNotificationPreferences = Schema.Struct({
  muted: Schema.Boolean,
  onNeedsPermission: Schema.Boolean,
  onCompleted: Schema.Boolean,
  onFailed: Schema.Boolean,
});
export type BotNotificationPreferences = typeof BotNotificationPreferences.Type;
export const DEFAULT_BOT_NOTIFICATIONS: BotNotificationPreferences = {
  muted: false,
  onNeedsPermission: true,
  onCompleted: true,
  onFailed: true,
};
export const BotAutoTidyTimeOfDay = TrimmedNonEmptyString.check(
  Schema.isPattern(/^([01]\d|2[0-3]):([0-5]\d)$/u),
);

const BotGovernanceSettings = {
  enabled: Schema.optional(Schema.Boolean),
  notifications: Schema.optional(BotNotificationPreferences),
  autoTidyMode: Schema.optional(Schema.Literals(["idle", "daily"])),
  autoTidyTimeOfDay: Schema.optional(BotAutoTidyTimeOfDay),
  autoTidyMemoryEnabled: Schema.optional(Schema.Boolean),
  autoTidyIdleMinutes: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 5, maximum: 1440 })),
  ),
};

const BotDefaults = {
  defaultProjectId: Schema.NullOr(ProjectId),
  modelSelection: Schema.NullOr(ModelSelection),
  runtimeMode: Schema.NullOr(RuntimeMode),
  interactionMode: Schema.NullOr(ProviderInteractionMode),
};

const itemsStaleDays = Schema.optional(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 90 })),
);

export const BotSummary = Schema.Struct({
  itemsStaleDays,
  id: BotId,
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(120)),
  icon: Schema.optional(Schema.NullOr(ReceivedProjectIcon)),
  slug: TrimmedNonEmptyString,
  homePath: Schema.optional(Schema.String),
  ...BotDefaults,
  ...BotGovernanceSettings,
  toolOverrides: Schema.optional(ThreadToolOverrides),
  primaryThreadId: Schema.NullOr(ThreadId),
  firstRunCompletedAt: Schema.optional(Schema.NullOr(IsoDateTime)),
  lastMemoryTidiedAt: Schema.optional(Schema.NullOr(IsoDateTime)),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  archivedAt: Schema.NullOr(IsoDateTime),
});
export type BotSummary = typeof BotSummary.Type;

export const BotMemoryRevision = Schema.Struct({
  id: TrimmedNonEmptyString,
  updatedAt: IsoDateTime,
  bytes: NonNegativeInt,
  summary: Schema.optional(Schema.String),
});
export type BotMemoryRevision = typeof BotMemoryRevision.Type;

export const BotDetail = Schema.Struct({
  ...BotSummary.fields,
  memoryFileCount: Schema.optional(NonNegativeInt),
  soulMarkdown: Schema.String,
  memoryMarkdown: Schema.String,
  memoryUpdatedAt: Schema.NullOr(IsoDateTime),
  memoryRevisions: Schema.Array(BotMemoryRevision),
});
export type BotDetail = typeof BotDetail.Type;

export const BotSubscribeEvent = Schema.Struct({
  type: Schema.Literal("snapshot"),
  bots: ForwardCompatibleArray(BotSummary),
});
export type BotSubscribeEvent = typeof BotSubscribeEvent.Type;
export const BotGetInput = Schema.Struct({ botId: BotId });
export type BotGetInput = typeof BotGetInput.Type;
export const BotGetResult = Schema.Struct({ bot: BotDetail });
export type BotGetResult = typeof BotGetResult.Type;

export const BotFileScope = Schema.Literals(["files", "memory"]);
export type BotFileScope = typeof BotFileScope.Type;

export const BotFileEntry = Schema.Struct({
  scope: BotFileScope,
  relativePath: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  isDirectory: Schema.Boolean,
  bytes: NonNegativeInt,
  updatedAt: IsoDateTime,
});
export type BotFileEntry = typeof BotFileEntry.Type;

export const BotListFilesInput = Schema.Struct({
  botId: BotId,
  scope: Schema.optional(BotFileScope),
  subpath: Schema.optional(Schema.String),
});
export const BotListFilesResult = Schema.Struct({
  homePath: Schema.String,
  entries: Schema.Array(BotFileEntry),
});
const fileKey = { botId: BotId, scope: BotFileScope, relativePath: TrimmedNonEmptyString };
export const BotReadFileInput = Schema.Struct(fileKey);
export const BotReadFileResult = Schema.Struct({ entry: BotFileEntry, content: Schema.String });
export const BotWriteFileInput = Schema.Struct({ ...fileKey, content: Schema.String });
export const BotWriteFileResult = Schema.Struct({ entry: BotFileEntry });
export const BotDeleteFileInput = Schema.Struct(fileKey);
export const BotDeleteFileResult = Schema.Struct({ relativePath: TrimmedNonEmptyString });
export type BotListFilesInput = typeof BotListFilesInput.Type;
export type BotListFilesResult = typeof BotListFilesResult.Type;
export type BotReadFileInput = typeof BotReadFileInput.Type;
export type BotReadFileResult = typeof BotReadFileResult.Type;
export type BotWriteFileInput = typeof BotWriteFileInput.Type;
export type BotWriteFileResult = typeof BotWriteFileResult.Type;
export type BotDeleteFileInput = typeof BotDeleteFileInput.Type;
export type BotDeleteFileResult = typeof BotDeleteFileResult.Type;
export const BotUpsertInput = Schema.Struct({
  itemsStaleDays,
  ...BotGovernanceSettings,
  botId: Schema.optional(BotId),
  name: BotSummary.fields.name,
  icon: Schema.optional(Schema.NullOr(ProjectIconOverride)),
  defaultProjectId: Schema.optional(BotDefaults.defaultProjectId),
  modelSelection: Schema.optional(BotDefaults.modelSelection),
  runtimeMode: Schema.optional(BotDefaults.runtimeMode),
  interactionMode: Schema.optional(BotDefaults.interactionMode),
  toolOverrides: Schema.optional(Schema.NullOr(ThreadToolOverrides)),
  soulMarkdown: Schema.optional(Schema.String),
  memoryMarkdown: Schema.optional(Schema.String),
});
export type BotUpsertInput = typeof BotUpsertInput.Type;
export const BotMutationResult = Schema.Struct({ bot: BotSummary });
export type BotMutationResult = typeof BotMutationResult.Type;
export const BotSetArchivedInput = Schema.Struct({ botId: BotId, archived: Schema.Boolean });
export type BotSetArchivedInput = typeof BotSetArchivedInput.Type;
export const BotDeleteInput = BotGetInput;
export type BotDeleteInput = typeof BotDeleteInput.Type;
export const BotDeleteResult = Schema.Struct({ botId: BotId });
export type BotDeleteResult = typeof BotDeleteResult.Type;
export const BotOpenPrimaryThreadInput = BotGetInput;
export type BotOpenPrimaryThreadInput = typeof BotOpenPrimaryThreadInput.Type;
export const BotOpenPrimaryThreadResult = Schema.Struct({
  bot: BotSummary,
  threadId: ThreadId,
  created: Schema.Boolean,
});
export type BotOpenPrimaryThreadResult = typeof BotOpenPrimaryThreadResult.Type;
export const BotWorkerSummary = Schema.Struct({
  taskId: NodeId,
  childThreadId: Schema.NullOr(ThreadId),
  remoteEnvironmentId: Schema.NullOr(EnvironmentId),
  title: Schema.NullOr(Schema.String),
  status: OrchestrationV2Subagent.fields.status,
  branch: Schema.NullOr(Schema.String),
  worktreePath: Schema.NullOr(Schema.String),
  updatedAt: IsoDateTime,
});
export type BotWorkerSummary = typeof BotWorkerSummary.Type;
export const BotListWorkersInput = BotGetInput;
export type BotListWorkersInput = typeof BotListWorkersInput.Type;
export const BotListWorkersResult = Schema.Struct({ workers: Schema.Array(BotWorkerSummary) });
export type BotListWorkersResult = typeof BotListWorkersResult.Type;
export const BotItemBucket = Schema.Literals(["needs_you", "in_progress", "waiting", "done"]);
export type BotItemBucket = typeof BotItemBucket.Type;
export const BotItemPullRequest = Schema.Struct({
  number: NonNegativeInt,
  title: Schema.NullOr(Schema.String),
  state: Schema.String,
  url: Schema.NullOr(Schema.String),
});
export const BotItemSummary = Schema.Struct({
  id: TrimmedNonEmptyString,
  bucket: BotItemBucket,
  kind: Schema.Literals(["thread", "worker"]),
  threadId: Schema.NullOr(ThreadId),
  remoteEnvironmentId: Schema.NullOr(EnvironmentId),
  taskId: Schema.NullOr(NodeId),
  title: Schema.NullOr(Schema.String),
  status: Schema.String,
  branch: Schema.NullOr(Schema.String),
  worktreePath: Schema.NullOr(Schema.String),
  pendingRequestKind: Schema.NullOr(ProviderRequestKind),
  hasPendingRequest: Schema.optional(Schema.Boolean),
  hasProposedPlan: Schema.Boolean,
  pullRequests: Schema.Array(BotItemPullRequest),
  updatedAt: IsoDateTime,
});
export type BotItemSummary = typeof BotItemSummary.Type;
export const BotListItemsInput = BotGetInput;
export type BotListItemsInput = typeof BotListItemsInput.Type;
export const BotListItemsResult = Schema.Struct({ items: Schema.Array(BotItemSummary) });
export type BotListItemsResult = typeof BotListItemsResult.Type;

export const BotTrackedItemStatus = Schema.Literals([
  "needs_you",
  "in_progress",
  "waiting",
  "done",
]);
export const BotTrackedItemLinkKind = Schema.Literals([
  "thread",
  "worker",
  "pull_request",
  "wait",
  "url",
]);
export const BotTrackedItemEventActor = Schema.Literals(["owner", "bot", "system"]);
export const BotTrackedItemEventKind = Schema.Literals([
  "created",
  "comment",
  "status_changed",
  "snoozed",
  "closed",
  "reopened",
  "linked",
  "wait_ended",
]);
export const BotTrackedItemLink = Schema.Struct({
  id: TrimmedNonEmptyString,
  kind: BotTrackedItemLinkKind,
  ref: TrimmedNonEmptyString,
  label: Schema.NullOr(Schema.String),
  createdAt: IsoDateTime,
});
export const BotTrackedItemEvent = Schema.Struct({
  id: TrimmedNonEmptyString,
  itemId: TrimmedNonEmptyString,
  actor: BotTrackedItemEventActor,
  kind: BotTrackedItemEventKind,
  body: Schema.String,
  createdAt: IsoDateTime,
});
export const BotTrackedItemSummary = Schema.Struct({
  id: TrimmedNonEmptyString,
  botId: BotId,
  number: PositiveInt,
  title: TrimmedNonEmptyString,
  body: Schema.String,
  status: BotTrackedItemStatus,
  sourceThreadId: Schema.NullOr(ThreadId),
  snoozedUntil: Schema.NullOr(IsoDateTime),
  closedAt: Schema.NullOr(IsoDateTime),
  isSnoozed: Schema.Boolean,
  isStale: Schema.Boolean,
  links: Schema.Array(BotTrackedItemLink),
  eventCount: NonNegativeInt,
  lastActivityAt: IsoDateTime,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export const BotTrackedItemDetail = Schema.Struct({
  item: BotTrackedItemSummary,
  events: Schema.Array(BotTrackedItemEvent),
});
export type BotTrackedItemStatus = typeof BotTrackedItemStatus.Type;
export type BotTrackedItemLink = typeof BotTrackedItemLink.Type;
export type BotTrackedItemEvent = typeof BotTrackedItemEvent.Type;
export type BotTrackedItemSummary = typeof BotTrackedItemSummary.Type;
export type BotTrackedItemDetail = typeof BotTrackedItemDetail.Type;

export const BotListTrackedItemsInput = Schema.Struct({
  botId: BotId,
  includeClosed: Schema.optional(Schema.Boolean),
});
export const BotListTrackedItemsResult = Schema.Struct({
  items: Schema.Array(BotTrackedItemSummary),
});
export const BotGetTrackedItemInput = Schema.Struct({
  botId: BotId,
  itemId: TrimmedNonEmptyString,
});
const itemTitle = TrimmedNonEmptyString.check(Schema.isMaxLength(240));
const itemBody = Schema.String.check(Schema.isMaxLength(32_768));
const itemComment = TrimmedNonEmptyString.check(Schema.isMaxLength(8_000));
export const BotCreateTrackedItemInput = Schema.Struct({
  botId: BotId,
  title: itemTitle,
  body: Schema.optional(itemBody),
  status: Schema.optional(BotTrackedItemStatus),
  sourceThreadId: Schema.optional(ThreadId),
});
export const BotUpdateTrackedItemInput = Schema.Struct({
  ...BotGetTrackedItemInput.fields,
  title: Schema.optional(itemTitle),
  body: Schema.optional(itemBody),
  status: Schema.optional(BotTrackedItemStatus),
});
export const BotCommentTrackedItemInput = Schema.Struct({
  ...BotGetTrackedItemInput.fields,
  body: itemComment,
  wakeBot: Schema.optional(Schema.Boolean),
});
export const BotSnoozeTrackedItemInput = Schema.Struct({
  ...BotGetTrackedItemInput.fields,
  snoozedUntil: Schema.NullOr(IsoDateTime),
});
export const BotCloseTrackedItemInput = Schema.Struct({
  ...BotGetTrackedItemInput.fields,
  closed: Schema.Boolean,
  comment: Schema.optional(itemComment),
});
export const BotLinkTrackedItemInput = Schema.Struct({
  ...BotGetTrackedItemInput.fields,
  kind: BotTrackedItemLinkKind,
  ref: TrimmedNonEmptyString.check(Schema.isMaxLength(4_096)),
  label: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(240))),
});
export const BotUnlinkTrackedItemInput = Schema.Struct({
  ...BotGetTrackedItemInput.fields,
  linkId: TrimmedNonEmptyString,
});

export const BotThreadSummary = Schema.Struct({
  id: ThreadId,
  projectId: ProjectId,
  title: Schema.String,
  status: OrchestrationV2ShellThreadStatus,
  isPrimary: Schema.Boolean,
  readOnly: Schema.Boolean,
  settled: Schema.Boolean,
  latestMessageExcerpt: Schema.NullOr(Schema.String),
  archivedAt: Schema.NullOr(IsoDateTime),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type BotThreadSummary = typeof BotThreadSummary.Type;
export const BotListThreadsInput = BotGetInput;
export type BotListThreadsInput = typeof BotListThreadsInput.Type;
export const BotListThreadsResult = Schema.Struct({ threads: Schema.Array(BotThreadSummary) });
export type BotListThreadsResult = typeof BotListThreadsResult.Type;
export const BotCreateThreadInput = Schema.Struct({
  botId: BotId,
  projectId: Schema.optional(Schema.NullOr(ProjectId)),
});
export type BotCreateThreadInput = typeof BotCreateThreadInput.Type;
export const BotCreateThreadResult = Schema.Struct({ bot: BotSummary, threadId: ThreadId });
export type BotCreateThreadResult = typeof BotCreateThreadResult.Type;
export const BotTidyMemoryInput = BotGetInput;
export type BotTidyMemoryInput = typeof BotTidyMemoryInput.Type;
export const BotTidyMemoryResult = Schema.Struct({
  bot: BotDetail,
  changed: Schema.Boolean,
  summary: Schema.String,
});
export type BotTidyMemoryResult = typeof BotTidyMemoryResult.Type;
export const BotUpdateMemoryInput = Schema.Struct({
  botId: BotId,
  content: Schema.String,
  mode: Schema.optional(Schema.Literals(["replace", "append"])),
});
export type BotUpdateMemoryInput = typeof BotUpdateMemoryInput.Type;
export const BotRestoreMemoryInput = Schema.Struct({
  botId: BotId,
  revisionId: TrimmedNonEmptyString,
});
export type BotRestoreMemoryInput = typeof BotRestoreMemoryInput.Type;

export const FeishuDomain = Schema.Literals(["feishu", "lark"]);
export type FeishuDomain = typeof FeishuDomain.Type;
export const FeishuDmThreadMode = Schema.Literals(["primary", "per_chat"]);
export type FeishuDmThreadMode = typeof FeishuDmThreadMode.Type;
export const FeishuWhoCanAskMode = Schema.Literals(["everyone", "allowlist"]);
export type FeishuWhoCanAskMode = typeof FeishuWhoCanAskMode.Type;
export const MAX_FEISHU_ALLOWED_SENDERS = 200;
export const FeishuAllowedSenderOpenIds = Schema.Array(TrimmedNonEmptyString).check(
  Schema.isMaxLength(MAX_FEISHU_ALLOWED_SENDERS),
);
const FeishuWhoCanAskSettings = {
  whoCanAskMode: Schema.optional(FeishuWhoCanAskMode),
  allowedSenderOpenIds: Schema.optional(FeishuAllowedSenderOpenIds),
};
export const BotFeishuWebhookEndpoint = Schema.Struct({
  path: TrimmedNonEmptyString,
  url: Schema.NullOr(TrimmedNonEmptyString),
});
export const BotFeishuConfig = Schema.Struct({
  ...FeishuWhoCanAskSettings,
  botId: BotId,
  enabled: Schema.Boolean,
  domain: FeishuDomain,
  appId: TrimmedNonEmptyString,
  hasAppSecret: Schema.Boolean,
  hasEncryptKey: Schema.Boolean,
  hasVerificationToken: Schema.Boolean,
  requireMentionInGroup: Schema.Boolean,
  dmThreadMode: FeishuDmThreadMode,
  botOpenId: Schema.NullOr(Schema.String),
  botAppName: Schema.NullOr(Schema.String),
  webhook: BotFeishuWebhookEndpoint,
  lastEventAt: Schema.NullOr(IsoDateTime),
  lastError: Schema.NullOr(Schema.String),
  blockedByPolicy: Schema.optionalKey(Schema.String),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type BotFeishuConfig = typeof BotFeishuConfig.Type;
export const BotFeishuBinding = Schema.Struct({
  botId: BotId,
  externalChatId: Schema.String,
  externalRootId: Schema.String,
  chatType: Schema.Literals(["p2p", "group"]),
  threadId: ThreadId,
  lastExternalMessageId: Schema.NullOr(Schema.String),
  lastSenderOpenId: Schema.NullOr(Schema.String),
  updatedAt: IsoDateTime,
});
export type BotFeishuBinding = typeof BotFeishuBinding.Type;
export const BotFeishuGetInput = BotGetInput;
export const BotFeishuGetResult = Schema.Struct({ config: Schema.NullOr(BotFeishuConfig) });
const FeishuSecret = TrimmedNonEmptyString.check(Schema.isMaxLength(4096));
export const BotFeishuUpsertInput = Schema.Struct({
  ...FeishuWhoCanAskSettings,
  botId: BotId,
  enabled: Schema.Boolean,
  domain: FeishuDomain,
  appId: TrimmedNonEmptyString.check(Schema.isMaxLength(256)),
  appSecret: Schema.optionalKey(FeishuSecret),
  encryptKey: Schema.optionalKey(FeishuSecret),
  clearEncryptKey: Schema.optionalKey(Schema.Boolean),
  verificationToken: Schema.optionalKey(FeishuSecret),
  clearVerificationToken: Schema.optionalKey(Schema.Boolean),
  requireMentionInGroup: Schema.Boolean,
  dmThreadMode: FeishuDmThreadMode,
});
export type BotFeishuUpsertInput = typeof BotFeishuUpsertInput.Type;
export const BotFeishuMutationResult = Schema.Struct({ config: BotFeishuConfig });
export const BotFeishuDeleteInput = BotGetInput;
export const BotFeishuDeleteResult = BotGetInput;
export const BotFeishuRotateWebhookTokenInput = BotGetInput;
export const BotFeishuTestConnectionInput = BotGetInput;
export const BotFeishuTestConnectionResult = Schema.Struct({
  ok: Schema.Boolean,
  botOpenId: Schema.NullOr(Schema.String),
  botAppName: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.String),
});
export const BotFeishuListBindingsInput = BotGetInput;
export const BotFeishuListBindingsResult = Schema.Struct({
  bindings: Schema.Array(BotFeishuBinding),
});
export class BotFeishuError extends Schema.TaggedError<BotFeishuError>()("BotFeishuError", {
  message: Schema.String,
}) {}

export const LinearWhoCanAskMode = Schema.Literals(["everyone", "allowlist"]);
export type LinearWhoCanAskMode = typeof LinearWhoCanAskMode.Type;
const LinearSettingText = TrimmedNonEmptyString.check(Schema.isMaxLength(256));
const LinearSettingsList = Schema.Array(LinearSettingText).check(Schema.isMaxLength(200));
const LinearSecret = TrimmedNonEmptyString.check(Schema.isMaxLength(4096));
const LinearIdentity = {
  viewerId: Schema.NullOr(Schema.String),
  viewerName: Schema.NullOr(Schema.String),
  viewerEmail: Schema.NullOr(Schema.String),
  orgName: Schema.NullOr(Schema.String),
};
const LinearTriggers = {
  triggerMention: Schema.Boolean,
  mentionHandle: Schema.String.check(Schema.isMaxLength(256)),
  triggerLabel: Schema.NullOr(LinearSettingText),
  triggerOnIssueCreated: Schema.Boolean,
  triggerOnAssigned: Schema.Boolean,
  triggerOnStateChanged: Schema.Boolean,
  teamKeys: LinearSettingsList,
  whoCanAskMode: LinearWhoCanAskMode,
  allowedActorIds: LinearSettingsList,
};
export const BotLinearWebhookEndpoint = Schema.Struct({
  path: TrimmedNonEmptyString,
  url: Schema.NullOr(TrimmedNonEmptyString),
});
export const BotLinearConfig = Schema.Struct({
  botId: BotId,
  enabled: Schema.Boolean,
  hasApiKey: Schema.Boolean,
  hasSigningSecret: Schema.Boolean,
  ...LinearTriggers,
  ...LinearIdentity,
  webhook: BotLinearWebhookEndpoint,
  lastEventAt: Schema.NullOr(IsoDateTime),
  lastError: Schema.NullOr(Schema.String),
  blockedByPolicy: Schema.optionalKey(Schema.String),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type BotLinearConfig = typeof BotLinearConfig.Type;
export const BotLinearBinding = Schema.Struct({
  botId: BotId,
  issueId: TrimmedNonEmptyString,
  issueIdentifier: TrimmedNonEmptyString,
  issueTitle: Schema.NullOr(Schema.String),
  issueUrl: Schema.NullOr(Schema.String),
  threadId: ThreadId,
  lastActorId: Schema.NullOr(Schema.String),
  lastActorName: Schema.NullOr(Schema.String),
  updatedAt: IsoDateTime,
});
export type BotLinearBinding = typeof BotLinearBinding.Type;
export const BotLinearGetInput = BotGetInput;
export const BotLinearGetResult = Schema.Struct({ config: Schema.NullOr(BotLinearConfig) });
export const BotLinearListBindingsInput = BotGetInput;
export const BotLinearListBindingsResult = Schema.Struct({
  bindings: Schema.Array(BotLinearBinding),
});
export const BotLinearUpsertInput = Schema.Struct({
  botId: BotId,
  enabled: Schema.Boolean,
  apiKey: Schema.optionalKey(LinearSecret),
  clearApiKey: Schema.optionalKey(Schema.Boolean),
  signingSecret: Schema.optionalKey(LinearSecret),
  clearSigningSecret: Schema.optionalKey(Schema.Boolean),
  triggerMention: Schema.optionalKey(LinearTriggers.triggerMention),
  mentionHandle: Schema.optionalKey(LinearTriggers.mentionHandle),
  triggerLabel: Schema.optionalKey(LinearTriggers.triggerLabel),
  triggerOnIssueCreated: Schema.optionalKey(LinearTriggers.triggerOnIssueCreated),
  triggerOnAssigned: Schema.optionalKey(LinearTriggers.triggerOnAssigned),
  triggerOnStateChanged: Schema.optionalKey(LinearTriggers.triggerOnStateChanged),
  teamKeys: Schema.optionalKey(LinearTriggers.teamKeys),
  whoCanAskMode: Schema.optionalKey(LinearTriggers.whoCanAskMode),
  allowedActorIds: Schema.optionalKey(LinearTriggers.allowedActorIds),
});
export type BotLinearUpsertInput = typeof BotLinearUpsertInput.Type;
export const BotLinearMutationResult = Schema.Struct({ config: BotLinearConfig });
export const BotLinearDeleteInput = BotGetInput;
export const BotLinearDeleteResult = BotGetInput;
export const BotLinearRotateWebhookTokenInput = BotGetInput;
export const BotLinearTestConnectionInput = BotGetInput;
export const BotLinearTestConnectionResult = Schema.Struct({
  ok: Schema.Boolean,
  ...LinearIdentity,
  error: Schema.NullOr(Schema.String),
});
export class BotLinearError extends Schema.TaggedError<BotLinearError>()("BotLinearError", {
  message: Schema.String,
}) {}

export const BotWaitKind = Schema.Literals(["timer", "pull_request"]);
export const BotWaitStatus = Schema.Literals(["waiting", "fired", "expired", "cancelled"]);
export const BotWaitSummary = Schema.Struct({
  id: TrimmedNonEmptyString,
  botId: BotId,
  threadId: ThreadId,
  itemId: Schema.NullOr(Schema.String),
  itemNumber: Schema.optional(Schema.NullOr(PositiveInt)),
  kind: BotWaitKind,
  label: TrimmedNonEmptyString,
  prompt: Schema.String,
  prUrl: Schema.NullOr(Schema.String),
  wakeAt: IsoDateTime,
  status: BotWaitStatus,
  outcomeSummary: Schema.NullOr(Schema.String),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  endedAt: Schema.NullOr(IsoDateTime),
});
export type BotWaitSummary = typeof BotWaitSummary.Type;

export const BotListWaitsInput = Schema.Struct({
  botId: BotId,
  includeEnded: Schema.optional(Schema.Boolean),
});
export const BotListWaitsResult = Schema.Struct({ waits: Schema.Array(BotWaitSummary) });
export const BotCancelWaitInput = Schema.Struct({
  botId: BotId,
  waitId: TrimmedNonEmptyString,
});
export const BotCancelWaitResult = Schema.Struct({ wait: BotWaitSummary });

export class BotError extends Schema.TaggedError<BotError>()("BotError", {
  reason: Schema.Literals([
    "invalid-id",
    "not-found",
    "not-bound",
    "archived",
    "too-large",
    "file-too-large",
    "invalid-file",
    "file-not-found",
    "memory-file-limit",
    "revision-not-found",
    "item-not-found",
    "invalid-item-thread",
    "wait-not-found",
    "wait-ended",
    "invalid-wake-time",
    "invalid-pr-deadline",
    "invalid-pr-url",
    "pr-unavailable",
    "no-project",
    "no-model",
    "storage",
    "launch",
    "generation",
  ]),
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    switch (this.reason) {
      case "invalid-id":
        return "Invalid Bot ID.";
      case "not-found":
        return "Bot not found.";
      case "not-bound":
        return "This thread is not bound to a Bot.";
      case "archived":
        return "Unarchive the Bot before opening its thread.";
      case "too-large":
        return "Bot Markdown cannot exceed 32 KiB per file.";
      case "file-too-large":
        return "Bot Home text files cannot exceed 256 KiB.";
      case "invalid-file":
        return "Invalid Bot file path or unsupported file type.";
      case "file-not-found":
        return "Bot file not found.";
      case "memory-file-limit":
        return "Bots can store up to 50 topic memory files.";
      case "revision-not-found":
        return "Bot memory revision not found.";
      case "item-not-found":
        return "Bot item not found.";
      case "invalid-item-thread":
        return "The source thread does not belong to this Bot.";
      case "wait-not-found":
        return "Bot wait not found.";
      case "wait-ended":
        return "This Bot wait has already ended.";
      case "invalid-wake-time":
        return "Provide either a timer delay of 1 to 43200 minutes or a future ISO timestamp.";
      case "invalid-pr-deadline":
        return "The pull request deadline must be 5 to 1440 minutes.";
      case "invalid-pr-url":
        return "Provide a GitHub pull request URL or owner/repo#number.";
      case "pr-unavailable":
        return "Could not read this pull request. Connect a GitHub account that has access to it and try again.";
      case "no-project":
        return "No project is available for the Bot.";
      case "no-model":
        return "No model is configured for the Bot.";
      case "storage":
        return "Could not access Bot storage.";
      case "launch":
        return "Could not open the Bot thread.";
      case "generation":
        return "Could not tidy Bot memory.";
    }
  }
}
