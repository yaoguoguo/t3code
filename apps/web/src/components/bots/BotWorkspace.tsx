import { useAtomValue } from "@effect/atom-react";
import {
  BOT_MARKDOWN_LIMIT,
  botMarkdownBytes,
  botItemsStaleDayLabel,
  botItemsStaleDayOptions,
  botMemoryMaintenanceMode,
  isBotAutoTidyTime,
  parseBotIdleMinutes,
  type BotMemoryMaintenanceMode,
} from "@t3tools/client-runtime/bots";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import {
  DEFAULT_BOT_NOTIFICATIONS,
  type BotDetail,
  type BotId,
  type BotUpsertInput,
  type EnvironmentId,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { EllipsisIcon } from "lucide-react";
import { useState } from "react";

import { useClientSettings } from "~/hooks/useSettings";
import type { BotWorkspaceTab } from "~/routes/_chat.bots";
import { useProjects } from "~/state/entities";
import { useEnvironmentQuery } from "~/state/query";
import { BotToolsSection } from "./BotToolsSection";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { formatDateTimeTimestamp } from "~/timestampFormat";
import { ProjectIconPickerDialog } from "../settings/ProjectIconPickerDialog";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel } from "../ui/collapsible";
import { Input } from "../ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Switch } from "../ui/switch";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { BotAvatar } from "./BotAvatar";
import { BotLiveItems, BotSchedules } from "./BotActivity";
import { BotWaitsSection } from "./BotWaitsSection";
import { BotChatsTab } from "./BotChatsTab";
import { BotFeishuSection } from "./BotFeishuSection";
import { BotLinearSection } from "./BotLinearSection";
import { BotFilesTab, BotTopicMemoryCard } from "./BotFilesTab";
import {
  BotDefaultsFields,
  BotDisclosure,
  BotSelect,
  MarkdownField,
  botCardClass,
  type BotDefaults,
} from "./BotFields";
import { useOpenBotChat } from "./useOpenBotChat";
import { BotTrackedItems } from "./BotTrackedItems";

export type { BotWorkspaceTab } from "~/routes/_chat.bots";
type WorkspaceProps = {
  environmentId: EnvironmentId;
  botId: BotId;
  onClose: () => void;
  onChatOpened?: () => void;
  initialTab?: BotWorkspaceTab | undefined;
  onTabChange?: (tab: BotWorkspaceTab) => void;
};

export function useBotDetail(environmentId: EnvironmentId, botId: BotId) {
  const messages = useMessages();
  return useEnvironmentQuery(
    serverEnvironment.botDetail({ environmentId, input: { botId } }),
    messages,
  );
}

export function BotWorkspace(props: WorkspaceProps) {
  const detail = useBotDetail(props.environmentId, props.botId);
  if (detail.data === null) {
    return detail.error ? (
      <div className="space-y-3">
        <p role="alert" className="text-sm text-destructive-foreground">
          {detail.error}
        </p>
        <Button size="sm" variant="outline" onClick={detail.refresh}>
          <T>Retry</T>
        </Button>
      </div>
    ) : (
      <p role="status" className="text-sm text-muted-foreground">
        <T>Loading bot…</T>
      </p>
    );
  }
  return (
    <WorkspaceContent
      {...props}
      bot={detail.data.bot}
      refreshing={detail.isPending}
      queryError={detail.error}
    />
  );
}

function WorkspaceContent({
  environmentId,
  bot,
  onClose,
  onChatOpened,
  initialTab,
  onTabChange,
  refreshing,
  queryError,
}: WorkspaceProps & {
  bot: BotDetail;
  refreshing: boolean;
  queryError: string | null;
}) {
  const gt = useGT();
  const messages = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const project = useProjects().find(
    (entry) => entry.environmentId === environmentId && entry.id === bot.defaultProjectId,
  );
  const [localTab, setLocalTab] = useState(initialTab);
  const [initialTopic, setInitialTopic] = useState<{ relativePath?: string | undefined } | null>(
    null,
  );
  const tab =
    (onTabChange ? initialTab : localTab) ?? (bot.archivedAt === null ? "items" : "chats");
  const setTab = onTabChange ?? setLocalTab;
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [settings, setSettings] = useState<BotDefaults & { name?: string }>({});
  const [staleDraft, setStaleDraft] = useState<number | null>(null);
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [soulDraft, setSoulDraft] = useState<string | null>(null);
  const [memoryDraft, setMemoryDraft] = useState<string | null>(null);
  const [autoTidyDraft, setAutoTidyDraft] = useState<BotMemoryMaintenanceMode | null>(null);
  const [idleDraft, setIdleDraft] = useState<string | null>(null);
  const [dailyDraft, setDailyDraft] = useState<string | null>(null);
  const [tidySummary, setTidySummary] = useState<string | null>(null);
  const canSave = useAtomValue(serverEnvironment.botsUpsert.permissionAtom(environmentId));
  const canArchive = useAtomValue(serverEnvironment.botsSetArchived.permissionAtom(environmentId));
  const canDelete = useAtomValue(serverEnvironment.botsDelete.permissionAtom(environmentId));
  const canOpen = useAtomValue(
    serverEnvironment.botsOpenPrimaryThread.permissionAtom(environmentId),
  );
  const canCreateThread = useAtomValue(
    serverEnvironment.botsCreateThread.permissionAtom(environmentId),
  );
  const canSaveMemory = useAtomValue(
    serverEnvironment.botsUpdateMemory.permissionAtom(environmentId),
  );
  const canRestore = useAtomValue(
    serverEnvironment.botsRestoreMemory.permissionAtom(environmentId),
  );
  const canTidy = useAtomValue(serverEnvironment.botsTidyMemory.permissionAtom(environmentId));
  const save = useAtomCommand(serverEnvironment.botsUpsert, { reportFailure: false });
  const archive = useAtomCommand(serverEnvironment.botsSetArchived, { reportFailure: false });
  const remove = useAtomCommand(serverEnvironment.botsDelete, { reportFailure: false });
  const saveMemory = useAtomCommand(serverEnvironment.botsUpdateMemory, { reportFailure: false });
  const restore = useAtomCommand(serverEnvironment.botsRestoreMemory, { reportFailure: false });
  const tidyMemory = useAtomCommand(serverEnvironment.botsTidyMemory, { reportFailure: false });
  const openChat = useOpenBotChat();
  const newChat = useOpenBotChat("new");

  const target = { environmentId, input: { botId: bot.id } };
  const archived = bot.archivedAt !== null;
  const locked = refreshing || pending;
  const soul = soulDraft ?? bot.soulMarkdown;
  const memory = memoryDraft ?? bot.memoryMarkdown;
  const name = settings.name ?? bot.name;
  const staleDays = staleDraft ?? bot.itemsStaleDays ?? 5;
  const staleOptions = botItemsStaleDayOptions.some((days) => days === staleDays)
    ? botItemsStaleDayOptions
    : [...botItemsStaleDayOptions, staleDays].toSorted((a, b) => a - b);
  const savedMaintenanceMode = botMemoryMaintenanceMode(bot);
  const autoTidy = autoTidyDraft ?? savedMaintenanceMode;
  const idleText = idleDraft ?? String(bot.autoTidyIdleMinutes ?? 60);
  const idleMinutes = parseBotIdleMinutes(idleText);
  const dailyTime = dailyDraft ?? bot.autoTidyTimeOfDay ?? "23:00";
  const memorySettingsInvalid =
    autoTidy === "idle"
      ? idleMinutes === null
      : autoTidy === "daily" && !isBotAutoTidyTime(dailyTime);
  const memorySettingsDirty =
    autoTidy !== savedMaintenanceMode ||
    (autoTidy === "idle" && idleDraft !== null) ||
    (autoTidy === "daily" && dailyDraft !== null) ||
    staleDraft !== null;
  const notifications = bot.notifications ?? DEFAULT_BOT_NOTIFICATIONS;
  const archiveAction = archived ? gt`Unarchive` : gt`Archive`;
  const tabs = [
    { value: "items", label: gt`Items` },
    { value: "chats", label: gt`Chats` },
    { value: "identity", label: gt`Identity` },
    { value: "files", label: gt`Files` },
    { value: "automations", label: gt`Automations` },
    { value: "settings", label: gt`Settings` },
  ] as const;
  const run = async <A, E>(
    command: () => Promise<AtomCommandResult<A, E>>,
    onSuccess: (value: A) => void,
  ) => {
    setError(null);
    setPending(true);
    const result = await command();
    setPending(false);
    if (result._tag === "Success") onSuccess(result.value);
    else if (!isAtomCommandInterrupted(result)) {
      setError(
        errorDisplayMessage(squashAtomCommandFailure(result), messages) ??
          gt`The bot request failed.`,
      );
    }
  };
  const saveProfile = (patch: Partial<BotUpsertInput>, done: () => void) =>
    void run(
      () => save({ environmentId, input: { botId: bot.id, name: bot.name, ...patch } }),
      done,
    );
  const saveIcon = (icon: NonNullable<BotUpsertInput["icon"]> | null) => {
    if (!canSave || locked) return;
    saveProfile({ icon }, () => {});
  };
  const setArchived = () =>
    void run(
      () => archive({ environmentId, input: { botId: bot.id, archived: !archived } }),
      onClose,
    );
  const goToChat = async (start: typeof openChat) => {
    setPending(true);
    const opened = await start(environmentId, bot.id);
    setPending(false);
    if (opened) onChatOpened?.();
  };

  return (
    <div className="@container/bot space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          {canSave ? (
            <Button
              size="icon-xl"
              variant="outline"
              aria-label={gt`Choose bot icon`}
              aria-haspopup="dialog"
              disabled={locked}
              onClick={() => setIconPickerOpen(true)}
            >
              <BotAvatar size="md" icon={bot.icon} />
            </Button>
          ) : (
            <BotAvatar size="md" icon={bot.icon} />
          )}
          <div className="min-w-0">
            <h2 className="text-lg font-semibold wrap-anywhere">{bot.name}</h2>
            <p className="text-xs text-muted-foreground wrap-anywhere">
              {archived ? (
                <T context="bot status">Archived</T>
              ) : bot.enabled === false ? (
                <T>Paused</T>
              ) : (
                <T context="bot status">Active</T>
              )}
              {" · "}
              {project?.title ??
                (bot.defaultProjectId ? gt`Unavailable project` : gt`No linked project`)}
              {" · "}
              {bot.modelSelection?.model ?? gt`Inherit project default`}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canOpen && !archived ? (
            <Button size="sm" disabled={locked} onClick={() => void goToChat(openChat)}>
              <T>Open chat</T>
            </Button>
          ) : null}
          {canCreateThread && !archived && tab !== "chats" ? (
            <Button
              size="sm"
              variant="outline"
              disabled={locked}
              onClick={() => void goToChat(newChat)}
            >
              <T>New chat</T>
            </Button>
          ) : null}
          {canArchive || canDelete || (canSave && bot.icon != null) ? (
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={gt`Bot actions`}
                    disabled={locked}
                  />
                }
              >
                <EllipsisIcon />
              </MenuTrigger>
              <MenuPopup align="end">
                {canSave && bot.icon != null ? (
                  <MenuItem onClick={() => saveIcon(null)}>
                    <T>Reset icon</T>
                  </MenuItem>
                ) : null}
                {canArchive ? <MenuItem onClick={setArchived}>{archiveAction}</MenuItem> : null}
                {canDelete ? (
                  <MenuItem variant="destructive" onClick={() => setConfirmDelete(true)}>
                    <T>Delete</T>
                  </MenuItem>
                ) : null}
              </MenuPopup>
            </Menu>
          ) : null}
        </div>
      </div>
      {error || queryError ? (
        <p role="alert" className="text-sm text-destructive-foreground">
          {error ?? queryError}
        </p>
      ) : null}
      <div className="overflow-x-auto p-0.5">
        <ToggleGroup
          value={[tab]}
          aria-label={gt`Bot workspace`}
          onValueChange={(next) => {
            const selected = tabs.find((entry) => entry.value === next[0]);
            if (selected) {
              setInitialTopic(null);
              setTab(selected.value);
            }
          }}
        >
          {tabs.map(({ value, label }) => (
            <Toggle key={value} value={value}>
              {label}
            </Toggle>
          ))}
        </ToggleGroup>
      </div>
      {tab === "items" ? (
        <>
          <BotTrackedItems environmentId={environmentId} botId={bot.id} archived={archived} />
          <Collapsible>
            <BotDisclosure>
              <T>Live threads & workers</T>
            </BotDisclosure>
            <CollapsiblePanel animate={false}>
              <div className="pt-2">
                <BotLiveItems environmentId={environmentId} botId={bot.id} />
              </div>
            </CollapsiblePanel>
          </Collapsible>
        </>
      ) : null}
      {tab === "files" ? (
        <BotFilesTab
          environmentId={environmentId}
          botId={bot.id}
          homePath={bot.homePath}
          initialTopic={initialTopic}
        />
      ) : null}
      {tab === "chats" ? (
        <BotChatsTab
          environmentId={environmentId}
          bot={bot}
          creating={locked}
          onNewChat={() => void goToChat(newChat)}
          onChatOpened={onChatOpened}
        />
      ) : null}
      {tab === "identity" ? (
        <>
          <section className={botCardClass}>
            <MarkdownField
              name="SOUL.md"
              value={soul}
              readOnly={!canSave || pending}
              onChange={setSoulDraft}
              action={
                canSave ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={
                      locked ||
                      soul === bot.soulMarkdown ||
                      botMarkdownBytes(soul) > BOT_MARKDOWN_LIMIT
                    }
                    onClick={() => saveProfile({ soulMarkdown: soul }, () => setSoulDraft(null))}
                  >
                    <T>Save soul</T>
                  </Button>
                ) : null
              }
            />
          </section>
          <section className={botCardClass}>
            <MarkdownField
              name="MEMORY.md"
              value={memory}
              readOnly={!canSaveMemory || pending}
              onChange={setMemoryDraft}
            />
            <div className="flex flex-wrap gap-2">
              {canSaveMemory ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={
                    locked ||
                    memory === bot.memoryMarkdown ||
                    botMarkdownBytes(memory) > BOT_MARKDOWN_LIMIT
                  }
                  onClick={() =>
                    void run(
                      () =>
                        saveMemory({ environmentId, input: { botId: bot.id, content: memory } }),
                      () => setMemoryDraft(null),
                    )
                  }
                >
                  <T>Save memory</T>
                </Button>
              ) : null}
              {canTidy ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={locked || memory !== bot.memoryMarkdown}
                  onClick={() => {
                    setTidySummary(null);
                    void run(
                      () => tidyMemory(target),
                      ({ summary }) => {
                        setMemoryDraft(null);
                        setTidySummary(summary);
                      },
                    );
                  }}
                >
                  <T>Tidy memory</T>
                </Button>
              ) : null}
            </div>
            {bot.lastMemoryTidiedAt ? (
              <p className="text-xs text-muted-foreground">{gt`Last tidied: ${{ time: formatDateTimeTimestamp(bot.lastMemoryTidiedAt, timestampFormat) }}`}</p>
            ) : null}
            {tidySummary ? (
              <p role="status" className="text-sm text-muted-foreground wrap-anywhere">
                {tidySummary}
              </p>
            ) : null}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
              <p className="text-sm text-muted-foreground">
                {savedMaintenanceMode === "daily"
                  ? gt`Daily at ${{ time: bot.autoTidyTimeOfDay ?? "23:00" }} (server time)`
                  : savedMaintenanceMode === "idle"
                    ? gt`Tidies after ${{ minutes: bot.autoTidyIdleMinutes ?? 60 }} idle minutes`
                    : gt`Automatic memory maintenance is off`}
              </p>
              <Button size="sm" variant="ghost" onClick={() => setTab("settings")}>
                <T>Memory settings</T>
              </Button>
            </div>
            <div className="border-t pt-2">
              <Collapsible>
                <BotDisclosure>
                  <T>Memory revisions</T>
                </BotDisclosure>
                <CollapsiblePanel animate={false}>
                  {bot.memoryRevisions.length === 0 ? (
                    <p className="px-2 py-2 text-sm text-muted-foreground">
                      <T>No memory revisions yet</T>
                    </p>
                  ) : (
                    <ul className="divide-y">
                      {bot.memoryRevisions.map((revision) => (
                        <li
                          key={revision.id}
                          className="flex flex-wrap items-center justify-between gap-2 py-2"
                        >
                          <span className="text-sm text-muted-foreground">
                            <time dateTime={revision.updatedAt}>
                              {formatDateTimeTimestamp(revision.updatedAt, timestampFormat)}
                            </time>
                            {" · "}
                            {gt`${{ bytes: revision.bytes }} B`}
                          </span>
                          {canRestore ? (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={locked}
                              onClick={() =>
                                void run(
                                  () =>
                                    restore({
                                      environmentId,
                                      input: { botId: bot.id, revisionId: revision.id },
                                    }),
                                  () => setMemoryDraft(null),
                                )
                              }
                            >
                              <T>Restore</T>
                            </Button>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )}
                </CollapsiblePanel>
              </Collapsible>
            </div>
          </section>
        </>
      ) : null}
      {tab === "identity" ? (
        <BotTopicMemoryCard
          environmentId={environmentId}
          botId={bot.id}
          onOpen={(relativePath) => {
            setInitialTopic({ relativePath });
            setTab("files");
          }}
        />
      ) : null}
      {tab === "automations" ? (
        <>
          <BotWaitsSection environmentId={environmentId} botId={bot.id} />
          <BotSchedules environmentId={environmentId} bot={bot} />
          <BotFeishuSection environmentId={environmentId} botId={bot.id} />
          <BotLinearSection environmentId={environmentId} botId={bot.id} />
        </>
      ) : null}
      {tab === "settings" ? (
        <>
          <form
            className={botCardClass}
            onSubmit={(event) => {
              event.preventDefault();
              if (!canSave || locked || !name.trim() || Object.keys(settings).length === 0) return;
              saveProfile({ ...settings, name: name.trim() }, () => setSettings({}));
            }}
          >
            <h3 className="text-sm font-semibold">
              <T>Agent &amp; Status</T>
            </h3>
            <BotSettingSwitch
              label={gt({ context: "Bot status switch" })`Enabled`}
              description={gt`Pause look-around schedules, waits, automatic memory maintenance, and incoming channel events without archiving this bot.`}
              checked={bot.enabled !== false}
              disabled={!canSave || locked}
              onChange={(enabled) => saveProfile({ enabled }, () => {})}
            />
            <div className="flex flex-wrap items-center gap-2">
              <BotAvatar size="md" icon={bot.icon} />
              {canSave ? (
                <>
                  <Button
                    size="sm"
                    type="button"
                    variant="outline"
                    aria-haspopup="dialog"
                    disabled={locked}
                    onClick={() => setIconPickerOpen(true)}
                  >
                    <T>Change icon</T>
                  </Button>
                  {bot.icon != null ? (
                    <Button
                      size="sm"
                      type="button"
                      variant="ghost"
                      disabled={locked}
                      onClick={() => saveIcon(null)}
                    >
                      <T>Reset icon</T>
                    </Button>
                  ) : null}
                </>
              ) : null}
            </div>
            <div className="grid gap-4 @md/bot:grid-cols-2">
              <label className="block min-w-0 space-y-1.5 text-sm font-medium">
                <span className="block">
                  <T>Name</T>
                </span>
                <Input
                  value={name}
                  maxLength={120}
                  disabled={!canSave || pending}
                  onChange={(event) => setSettings({ ...settings, name: event.target.value })}
                />
              </label>
              <BotDefaultsFields
                environmentId={environmentId}
                value={{ ...bot, ...settings }}
                disabled={!canSave || pending}
                update={(patch) => setSettings((previous) => ({ ...previous, ...patch }))}
              />
            </div>
            <Button
              size="sm"
              type="submit"
              disabled={!canSave || locked || !name.trim() || Object.keys(settings).length === 0}
            >
              <T>Save profile</T>
            </Button>
          </form>
          <form
            className={botCardClass}
            onSubmit={(event) => {
              event.preventDefault();
              if (!canSave || locked || !memorySettingsDirty || memorySettingsInvalid) return;
              saveProfile(
                {
                  ...(staleDraft === null ? {} : { itemsStaleDays: staleDraft }),
                  ...(autoTidyDraft === null ? {} : { autoTidyMemoryEnabled: autoTidy !== "off" }),
                  ...(autoTidy === "idle" && idleMinutes !== null
                    ? { autoTidyMode: autoTidy, autoTidyIdleMinutes: idleMinutes }
                    : autoTidy === "daily"
                      ? { autoTidyMode: autoTidy, autoTidyTimeOfDay: dailyTime }
                      : {}),
                },
                () => {
                  setStaleDraft(null);
                  setAutoTidyDraft(null);
                  setIdleDraft(null);
                  setDailyDraft(null);
                },
              );
            }}
          >
            <h3 className="text-sm font-semibold">
              <T>Memory &amp; Items</T>
            </h3>
            <div className="grid gap-4 @md/bot:grid-cols-2">
              <BotSelect<BotMemoryMaintenanceMode>
                label={gt`Memory maintenance`}
                value={autoTidy}
                options={[
                  { value: "off", label: gt`Off` },
                  { value: "idle", label: gt`When idle` },
                  { value: "daily", label: gt({ context: "bot memory maintenance" })`Daily` },
                ]}
                disabled={!canSave || locked}
                onChange={setAutoTidyDraft}
              />
              {autoTidy === "idle" ? (
                <label className="block space-y-1.5 text-sm font-medium">
                  <span className="block">
                    <T>Idle minutes</T>
                  </span>
                  <Input
                    type="number"
                    min={5}
                    max={1440}
                    value={idleText}
                    disabled={!canSave || locked}
                    aria-invalid={idleMinutes === null}
                    onChange={(event) => setIdleDraft(event.target.value)}
                  />
                </label>
              ) : autoTidy === "daily" ? (
                <label className="block space-y-1.5 text-sm font-medium">
                  <span className="block">
                    <T>Daily time</T>
                  </span>
                  <Input
                    type="time"
                    aria-label={gt`Daily time`}
                    value={dailyTime}
                    disabled={!canSave || locked}
                    aria-invalid={!isBotAutoTidyTime(dailyTime)}
                    onChange={(event) => setDailyDraft(event.target.value)}
                  />
                  <span className="block text-xs font-normal text-muted-foreground">
                    <T>Uses the server's local time.</T>
                  </span>
                </label>
              ) : null}
              <BotSelect
                label={gt`Mark items stale after`}
                value={String(staleDays)}
                options={staleOptions.map((days) => ({
                  value: String(days),
                  label: botItemsStaleDayLabel(days, messages),
                }))}
                disabled={!canSave || locked}
                onChange={(value) => setStaleDraft(Number(value))}
              />
            </div>
            <Button
              size="sm"
              type="submit"
              disabled={!canSave || locked || !memorySettingsDirty || memorySettingsInvalid}
            >
              <T>Save memory settings</T>
            </Button>
          </form>
          <BotToolsSection
            environmentId={environmentId}
            bot={bot}
            canSave={canSave && !locked}
            onSave={(toolOverrides) => saveProfile({ toolOverrides }, () => {})}
          />
          <section className={botCardClass}>
            <h3 className="text-sm font-semibold">
              <T>Notifications</T>
            </h3>
            <BotSettingSwitch
              label={gt`Mute notifications`}
              description={gt`Unread dots still appear.`}
              checked={notifications.muted}
              disabled={!canSave || locked}
              onChange={(muted) =>
                saveProfile({ notifications: { ...notifications, muted } }, () => {})
              }
            />
            {(
              [
                ["onNeedsPermission", gt`Needs permission`],
                ["onCompleted", gt`Task completed`],
                ["onFailed", gt`Failed / unable to complete`],
              ] as const
            ).map(([key, label]) => (
              <BotSettingSwitch
                key={key}
                label={label}
                checked={notifications[key]}
                disabled={!canSave || locked || notifications.muted}
                onChange={(checked) =>
                  saveProfile({ notifications: { ...notifications, [key]: checked } }, () => {})
                }
              />
            ))}
          </section>
          {canArchive || canDelete ? (
            <section className={botCardClass}>
              <h3 className="text-sm font-semibold">
                <T>Danger zone</T>
              </h3>
              <p className="text-sm text-muted-foreground">
                <T>Archiving hides this bot from the sidebar. Its existing chats stay available.</T>
              </p>
              <div className="flex flex-wrap gap-2">
                {canArchive ? (
                  <Button size="sm" variant="outline" disabled={locked} onClick={setArchived}>
                    {archiveAction}
                  </Button>
                ) : null}
                {canDelete ? (
                  <Button
                    size="sm"
                    variant="destructive-outline"
                    disabled={locked}
                    onClick={() => setConfirmDelete(true)}
                  >
                    <T>Delete</T>
                  </Button>
                ) : null}
              </div>
            </section>
          ) : null}
        </>
      ) : null}
      <ProjectIconPickerDialog
        title={gt`Choose bot icon`}
        projectName={bot.name}
        current={bot.icon ?? null}
        open={iconPickerOpen}
        onOpenChange={setIconPickerOpen}
        onSelect={saveIcon}
      />
      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <T>Delete this bot?</T>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <T>
                The bot configuration, files, and memory will be permanently deleted. Its chats will
                remain.
              </T>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button
              variant="destructive"
              disabled={!canDelete || locked}
              onClick={() => {
                setConfirmDelete(false);
                void run(() => remove(target), onClose);
              }}
            >
              <T>Delete bot</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </div>
  );
}

function BotSettingSwitch({
  label,
  description,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="text-sm font-medium">{label}</p>
        {description && <p className="text-xs text-muted-foreground">{description}</p>}
      </div>
      <Switch aria-label={label} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </div>
  );
}
