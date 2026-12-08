export const BOT_MARKDOWN_LIMIT = 32 * 1024;

const encoder = new TextEncoder();

export const botMarkdownBytes = (content: string) => encoder.encode(content).byteLength;
import { BotAutoTidyTimeOfDay, type BotFeishuBinding } from "@t3tools/contracts";
import type {
  BotFeishuConfig,
  BotFeishuUpsertInput,
  BotLinearBinding,
  BotLinearConfig,
  BotLinearUpsertInput,
  BotId,
  BotItemBucket,
  BotSummary,
  BotThreadSummary,
  BotTrackedItemEvent,
  BotTrackedItemStatus,
  BotTrackedItemSummary,
  BotWaitSummary,
  ModelSelection,
  ProjectId,
  ScheduledTask,
  ScheduledTaskUpsertInput,
  ThreadToolOverrides,
} from "@t3tools/contracts";
import { mergeThreadToolOverrides, withThreadToolOverride } from "@t3tools/shared/agentTools";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { msg, type M, type Msg } from "gt-i18n";
import { errorDisplayMessage } from "./errors/translatable.ts";

export function botFileErrorMessage(error: unknown, resolve: M): string | null {
  if (
    typeof error === "object" &&
    error !== null &&
    "_tag" in error &&
    error._tag === "BotError" &&
    "reason" in error
  ) {
    switch (error.reason) {
      case "invalid-file":
        return resolve(msg("Invalid Bot file path or unsupported file type."));
      case "file-not-found":
        return resolve(msg("Bot file not found."));
      case "file-too-large":
        return resolve(msg("Bot Home text files cannot exceed 256 KiB."));
      case "too-large":
        return resolve(msg("Topic memory files cannot exceed 32 KiB."));
      case "memory-file-limit":
        return resolve(msg("Bots can store up to 50 topic memory files."));
      case "storage":
        return resolve(msg("Could not access Bot storage."));
    }
  }
  return errorDisplayMessage(error, resolve);
}

export const botThreadStatusLabels = {
  idle: msg("Idle"),
  preparing: msg("Preparing"),
  queued: msg("Queued"),
  starting: msg("Starting"),
  running: msg("Working"),
  waiting: msg("Waiting"),
  completed: msg("Done"),
  interrupted: msg("Stopped"),
  failed: msg("Failed"),
  cancelled: msg("Cancelled"),
  rolled_back: msg("Rolled back"),
} satisfies Record<BotThreadSummary["status"], string>;

export const botTrackedItemStatusLabels = {
  needs_you: msg("Needs you"),
  in_progress: msg("In progress"),
  waiting: msg("Waiting"),
  done: msg("Done"),
} satisfies Record<BotTrackedItemStatus, string>;

export const botTrackedItemFilters = [
  "all",
  "needs_you",
  "in_progress",
  "waiting",
  "done",
  "attention",
] as const;
export type BotTrackedItemFilter = (typeof botTrackedItemFilters)[number];
export const botTrackedItemFilterLabels = {
  ...botTrackedItemStatusLabels,
  all: msg("All"),
  attention: msg("Snoozed / Stale"),
} satisfies Record<BotTrackedItemFilter, string>;

export function matchesBotTrackedItemFilter(
  item: BotTrackedItemSummary,
  filter: BotTrackedItemFilter,
) {
  if (filter === "all") return true;
  if (filter === "attention") return item.isSnoozed || item.isStale;
  return item.status === filter && !item.isSnoozed;
}

export const botTrackedItemActorLabels = {
  owner: msg("You"),
  bot: msg("Bot"),
  system: msg({ context: "bot item timeline actor" })`System`,
} satisfies Record<BotTrackedItemEvent["actor"], Msg | string>;

export const botTrackedItemEventLabels = {
  created: msg("Created the item"),
  comment: msg("Commented"),
  status_changed: msg("Changed the status"),
  snoozed: msg("Snoozed the item"),
  closed: msg("Closed the item"),
  reopened: msg("Reopened the item"),
  linked: msg("Added a link"),
  wait_ended: msg("Wait ended"),
} satisfies Record<BotTrackedItemEvent["kind"], string>;

export const botItemSnoozeLabels = {
  hour: msg("1 hour"),
  tomorrow: msg("Tomorrow"),
  week: msg("Next week"),
};

export const botWaitKindLabels = {
  timer: msg({ context: "Bot wait kind" })`Timer`,
  pull_request: msg({ context: "Bot wait kind" })`Pull request`,
} satisfies Record<BotWaitSummary["kind"], string | Msg>;

export const botWaitStatusLabels = {
  waiting: msg("Waiting"),
  fired: msg("Fired"),
  expired: msg("Expired"),
  cancelled: msg("Cancelled"),
} satisfies Record<BotWaitSummary["status"], string | Msg>;

export function botItemSnoozeUntil(duration: keyof typeof botItemSnoozeLabels, now: number) {
  return DateTime.formatIso(
    DateTime.add(
      DateTime.makeUnsafe(now),
      duration === "hour" ? { hours: 1 } : { days: duration === "tomorrow" ? 1 : 7 },
    ),
  );
}

export const botItemsStaleDayOptions = [0, 1, 3, 5, 7, 14, 30] as const;
export function botItemsStaleDayLabel(days: number, resolve: M) {
  if (days === 0) return resolve(msg("Never"));
  if (days === 1) return resolve(msg("1 day"));
  return resolve(msg`${{ days }} days`);
}

export function botTrackedItemEventText(
  event: BotTrackedItemEvent,
  resolve: M,
  formatDate: (iso: string) => string,
) {
  if (event.kind === "snoozed") {
    return event.body === "" ? resolve(msg("Unsnoozed the item")) : formatDate(event.body);
  }
  if (event.kind === "status_changed") {
    const label = Object.entries(botTrackedItemStatusLabels).find(
      ([status]) => status === event.body,
    )?.[1];
    return label === undefined ? event.body : resolve(label);
  }
  return event.body;
}

export function botTrackedItemExternalUrl(ref: string) {
  try {
    const url = new URL(ref);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

export function botThreadDisplayTitle(thread: BotThreadSummary, botName: string) {
  const title = thread.title.trim();
  return title && title !== "New thread" && title !== botName
    ? title
    : (thread.latestMessageExcerpt ?? (title === botName ? title : null));
}

export function botHasToolOverride(
  overrides: ThreadToolOverrides | undefined,
  kind: keyof ThreadToolOverrides,
  name: string,
) {
  return Object.keys(overrides?.[kind] ?? {}).some((key) =>
    kind === "skills" ? key.toLowerCase() === name.toLowerCase() : key === name,
  );
}

export function withBotToolOverride(
  overrides: ThreadToolOverrides | undefined,
  kind: keyof ThreadToolOverrides,
  name: string,
  enabled: boolean,
  settingsEnabled: boolean,
) {
  return (
    mergeThreadToolOverrides(
      withThreadToolOverride(overrides, kind, name, enabled, settingsEnabled),
    ) ?? null
  );
}

export type BotFeishuDraft = Partial<Omit<BotFeishuUpsertInput, "botId">>;

export function botFeishuInput(
  botId: BotId,
  config: BotFeishuConfig | null,
  draft: BotFeishuDraft,
): BotFeishuUpsertInput {
  const appSecret = draft.appSecret?.trim();
  const encryptKey = draft.encryptKey?.trim();
  const verificationToken = draft.verificationToken?.trim();
  return {
    botId,
    enabled: draft.enabled ?? config?.enabled ?? true,
    domain: draft.domain ?? config?.domain ?? "feishu",
    appId: (draft.appId ?? config?.appId ?? "").trim(),
    requireMentionInGroup: draft.requireMentionInGroup ?? config?.requireMentionInGroup ?? true,
    dmThreadMode: draft.dmThreadMode ?? config?.dmThreadMode ?? "primary",
    whoCanAskMode: draft.whoCanAskMode ?? config?.whoCanAskMode ?? "everyone",
    allowedSenderOpenIds: draft.allowedSenderOpenIds ?? config?.allowedSenderOpenIds ?? [],
    ...(appSecret ? { appSecret } : {}),
    ...(encryptKey ? { encryptKey } : draft.clearEncryptKey ? { clearEncryptKey: true } : {}),
    ...(verificationToken
      ? { verificationToken }
      : draft.clearVerificationToken
        ? { clearVerificationToken: true }
        : {}),
  };
}

export function recentFeishuSenders(
  bindings: readonly BotFeishuBinding[],
  allowed: readonly string[],
) {
  const seen = new Set(allowed);
  const recent: string[] = [];
  for (const { lastSenderOpenId } of bindings) {
    if (!lastSenderOpenId || seen.has(lastSenderOpenId)) continue;
    seen.add(lastSenderOpenId);
    recent.push(lastSenderOpenId);
    if (recent.length === 8) break;
  }
  return recent;
}

export type BotLinearDraft = Partial<
  Omit<BotLinearUpsertInput, "botId" | "teamKeys" | "triggerLabel">
> & {
  readonly teams?: string;
  readonly label?: string;
};

export function botLinearInput(
  botId: BotId,
  config: BotLinearConfig | null,
  draft: BotLinearDraft,
) {
  const apiKey = draft.apiKey?.trim();
  const signingSecret = draft.signingSecret?.trim();
  return {
    botId,
    enabled: draft.enabled ?? config?.enabled ?? true,
    triggerMention: draft.triggerMention ?? config?.triggerMention ?? true,
    mentionHandle: (draft.mentionHandle ?? config?.mentionHandle ?? "").trim(),
    triggerLabel:
      draft.label === undefined ? (config?.triggerLabel ?? null) : draft.label.trim() || null,
    triggerOnIssueCreated: draft.triggerOnIssueCreated ?? config?.triggerOnIssueCreated ?? false,
    triggerOnAssigned: draft.triggerOnAssigned ?? config?.triggerOnAssigned ?? false,
    triggerOnStateChanged: draft.triggerOnStateChanged ?? config?.triggerOnStateChanged ?? false,
    teamKeys:
      draft.teams === undefined
        ? (config?.teamKeys ?? [])
        : [
            ...new Set(
              draft.teams
                .split(/[\s,]+/)
                .map((key) => key.toLowerCase())
                .filter(Boolean),
            ),
          ],
    whoCanAskMode: draft.whoCanAskMode ?? config?.whoCanAskMode ?? "everyone",
    allowedActorIds: draft.allowedActorIds ?? config?.allowedActorIds ?? [],
    ...(apiKey ? { apiKey } : draft.clearApiKey ? { clearApiKey: true } : {}),
    ...(signingSecret
      ? { signingSecret }
      : draft.clearSigningSecret
        ? { clearSigningSecret: true }
        : {}),
  } satisfies BotLinearUpsertInput;
}

export function recentLinearActors(
  bindings: readonly BotLinearBinding[],
  allowed: readonly string[],
) {
  const seen = new Set(allowed.map((actor) => actor.toLowerCase()));
  const recent: Array<{ id: string; name: string }> = [];
  for (const { lastActorId: id, lastActorName } of bindings) {
    if (!id || seen.has(id.toLowerCase())) continue;
    seen.add(id.toLowerCase());
    recent.push({ id, name: lastActorName ?? id });
    if (recent.length === 8) break;
  }
  return recent;
}

export const botScheduleRunLabels = {
  never: msg("Not run yet"),
  running: msg("Running"),
  succeeded: msg("Succeeded"),
  failed: msg("Failed"),
} satisfies Record<ScheduledTask["lastRunStatus"], string>;

export const botItemBuckets = ["needs_you", "in_progress", "waiting", "done"] as const;

export const botItemBucketLabels = {
  needs_you: msg("Needs you"),
  in_progress: msg("In progress"),
  waiting: msg("Waiting"),
  done: msg("Done"),
} satisfies Record<BotItemBucket, string>;

export function parseBotIdleMinutes(value: string) {
  const minutes = Number(value);
  return /^\d+$/u.test(value) && minutes >= 5 && minutes <= 1440 ? minutes : null;
}

export const isBotAutoTidyTime = Schema.is(BotAutoTidyTimeOfDay);
export type BotMemoryMaintenanceMode = "off" | "idle" | "daily";
export const botMemoryMaintenanceMode = (bot: BotSummary | null): BotMemoryMaintenanceMode =>
  bot?.autoTidyMemoryEnabled ? (bot.autoTidyMode ?? "idle") : "off";

export function matchComposerBots(bots: readonly BotSummary[], query: string) {
  const typed = query.trim().toLowerCase();
  const needle = typed.replace(/^bot:/u, "");
  return bots
    .flatMap((bot) => {
      if (bot.archivedAt !== null) return [];
      const name = bot.name.toLowerCase();
      const slug = bot.slug.toLowerCase();
      const score =
        name === needle || slug === needle
          ? 0
          : name.startsWith(needle) || slug.startsWith(needle)
            ? 1
            : name.includes(needle)
              ? 2
              : -1;
      return score === -1 ? [] : [{ bot, score }];
    })
    .sort(
      (a, b) =>
        a.score - b.score ||
        a.bot.name.localeCompare(b.bot.name) ||
        a.bot.id.localeCompare(b.bot.id),
    )
    .slice(0, 6)
    .map(({ bot }) => bot);
}

// No leading @, matching model mentions: the editor reserves bare @ references for file chips.
export const formatComposerBotMention = (slug: string) => `bot:${slug}`;

export const newLookAroundDraft = {
  title: "",
  prompt: "",
  mode: "fixed_time" as "fixed_time" | "interval",
  timeOfDay: "09:00",
  intervalMinutes: "60",
  readOnly: true,
};

export function lookAroundInput(
  bot: BotSummary,
  projectId: ProjectId | null,
  fallbackModel: ModelSelection | null,
  draft: typeof newLookAroundDraft,
  creationSource: "web" | "mobile",
): ScheduledTaskUpsertInput | null {
  const { mode, timeOfDay, intervalMinutes, readOnly } = draft;
  const title = draft.title.trim();
  const prompt = draft.prompt.trim();
  const modelSelection = bot.modelSelection ?? fallbackModel;
  const everyMs = Number(intervalMinutes) * 60_000;
  const schedule =
    mode === "fixed_time"
      ? /^(?:[01]\d|2[0-3]):[0-5]\d$/u.test(timeOfDay)
        ? { type: mode, timeOfDay }
        : null
      : /^\d+$/u.test(intervalMinutes) && everyMs >= 60_000 && Number.isSafeInteger(everyMs)
        ? { type: mode, everyMs }
        : null;
  if (!title || !prompt || !schedule || bot.archivedAt !== null || !projectId || !modelSelection)
    return null;
  return {
    title,
    prompt,
    schedule,
    projectId,
    modelSelection,
    creationSource,
    readOnly,
    botId: bot.id,
    enabled: true,
    threadMode: "fresh_session",
    workspaceStrategy: { type: "root" },
    runtimeMode: bot.runtimeMode ?? "approval-required",
    interactionMode: bot.interactionMode ?? "default",
  };
}

export function scheduledTaskBotLabel(
  bot: BotSummary | undefined,
  botId: BotId,
  resolve: M,
): string {
  if (!bot) return resolve(msg`Unavailable bot: ${{ botId }}`);
  if (bot.archivedAt !== null) return resolve(msg`${{ name: bot.name }} (archived)`);
  return bot.name;
}

export function scheduledTaskBotOptions(
  bots: readonly BotSummary[],
  selectedId: BotId | null,
  resolve: M,
) {
  const active = bots.filter((bot) => bot.archivedAt === null);
  return [
    { value: "", label: resolve(msg("None")) },
    ...active.map((bot) => ({ value: bot.id, label: bot.name })),
    ...(selectedId !== null && !active.some((bot) => bot.id === selectedId)
      ? [
          {
            value: selectedId,
            label: scheduledTaskBotLabel(
              bots.find((bot) => bot.id === selectedId),
              selectedId,
              resolve,
            ),
          },
        ]
      : []),
  ];
}
