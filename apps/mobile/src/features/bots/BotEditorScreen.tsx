import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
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
  BotId,
  DEFAULT_BOT_NOTIFICATIONS,
  EnvironmentId,
  type BotDetail,
  type BotNotificationPreferences,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import * as Dialog from "../../components/ui/Dialog";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { SettingsSection } from "../settings/components/SettingsSection";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { BotChats, BotItems, BotSchedules, BotWaits } from "./BotActivity";
import { BotAvatar } from "./BotAvatar";
import { BotFeishuSection } from "./BotFeishuSection";
import { BotLinearSection } from "./BotLinearSection";
import { BotFilesSection } from "./BotFilesSection";
import { BotToolsSection } from "./BotToolsSection";
import { BotTrackedItems } from "./BotTrackedItems";
import { useOpenBotChat } from "./useOpenBotChat";

export function BotEditorScreen({
  route,
}: {
  route: { params: { environmentId: string; botId?: string | undefined } };
}) {
  const gt = useGT();
  const environmentId = EnvironmentId.make(route.params.environmentId);
  const botId = route.params.botId === undefined ? null : BotId.make(route.params.botId);
  const detail = useEnvironmentQuery(
    botId === null ? null : serverEnvironment.botDetail({ environmentId, input: { botId } }),
  );
  return (
    <SettingsScreen title={detail.data?.bot.name ?? (botId === null ? gt`New bot` : gt`Bot`)}>
      <ScreenScrollView
        className="flex-1"
        contentContainerClassName="gap-4 px-5 py-4"
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        {detail.error ? (
          <AppText accessibilityRole="alert" className="text-danger-text">
            {detail.error}
          </AppText>
        ) : null}
        {botId === null || detail.data !== null ? (
          <BotEditor
            key={JSON.stringify([environmentId, botId])}
            environmentId={environmentId}
            bot={detail.data?.bot ?? null}
            refreshing={detail.isPending}
          />
        ) : detail.error ? (
          <Button label={gt`Retry`} onPress={detail.refresh} />
        ) : (
          <AppText className="text-foreground-muted">{gt`Loading bot…`}</AppText>
        )}
      </ScreenScrollView>
    </SettingsScreen>
  );
}

function BotEditor({
  environmentId,
  bot,
  refreshing,
}: {
  environmentId: EnvironmentId;
  bot: BotDetail | null;
  refreshing: boolean;
}) {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useNavigation();
  const selectDetail = useSelectWorkspaceDetail();
  const openChat = useOpenBotChat();
  const canSave = useAtomValue(serverEnvironment.botsUpsert.permissionAtom(environmentId));
  const canArchive = useAtomValue(serverEnvironment.botsSetArchived.permissionAtom(environmentId));
  const canDelete = useAtomValue(serverEnvironment.botsDelete.permissionAtom(environmentId));
  const canOpen = useAtomValue(
    serverEnvironment.botsOpenPrimaryThread.permissionAtom(environmentId),
  );
  const canSaveMemory = useAtomValue(
    serverEnvironment.botsUpdateMemory.permissionAtom(environmentId),
  );
  const canRestore = useAtomValue(
    serverEnvironment.botsRestoreMemory.permissionAtom(environmentId),
  );
  const canCreateThread = useAtomValue(
    serverEnvironment.botsCreateThread.permissionAtom(environmentId),
  );
  const canTidy = useAtomValue(serverEnvironment.botsTidyMemory.permissionAtom(environmentId));
  const save = useAtomCommand(serverEnvironment.botsUpsert, { reportFailure: false });
  const archive = useAtomCommand(serverEnvironment.botsSetArchived, { reportFailure: false });
  const remove = useAtomCommand(serverEnvironment.botsDelete, { reportFailure: false });
  const storeMemory = useAtomCommand(serverEnvironment.botsUpdateMemory, { reportFailure: false });
  const restore = useAtomCommand(serverEnvironment.botsRestoreMemory, { reportFailure: false });
  const createThread = useAtomCommand(serverEnvironment.botsCreateThread, { reportFailure: false });
  const tidyMemory = useAtomCommand(serverEnvironment.botsTidyMemory, { reportFailure: false });
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [enabledDraft, setEnabledDraft] = useState<boolean | null>(null);
  const [notificationDraft, setNotificationDraft] = useState<BotNotificationPreferences | null>(
    null,
  );
  const [autoTidyDraft, setAutoTidyDraft] = useState<BotMemoryMaintenanceMode | null>(null);
  const [idleDraft, setIdleDraft] = useState<string | null>(null);
  const [dailyDraft, setDailyDraft] = useState<string | null>(null);
  const [staleDraft, setStaleDraft] = useState<number | null>(null);
  const [soulDraft, setSoulDraft] = useState<string | null>(null);
  const [memoryDraft, setMemoryDraft] = useState<string | null>(null);
  const [tidySummary, setTidySummary] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [revisionsOpen, setRevisionsOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = nameDraft ?? bot?.name ?? "";
  const soul = soulDraft ?? bot?.soulMarkdown ?? "";
  const memory = memoryDraft ?? bot?.memoryMarkdown ?? "";
  const enabled = enabledDraft ?? bot?.enabled ?? true;
  const notifications = notificationDraft ?? bot?.notifications ?? DEFAULT_BOT_NOTIFICATIONS;
  const autoTidy = autoTidyDraft ?? botMemoryMaintenanceMode(bot);
  const idleText = idleDraft ?? String(bot?.autoTidyIdleMinutes ?? 60);
  const idleMinutes = parseBotIdleMinutes(idleText);
  const dailyTime = dailyDraft ?? bot?.autoTidyTimeOfDay ?? "23:00";
  const governanceDirty =
    enabledDraft !== null ||
    notificationDraft !== null ||
    autoTidyDraft !== null ||
    (autoTidy === "daily" && dailyDraft !== null) ||
    (autoTidy === "idle" && idleDraft !== null);
  const staleDays = staleDraft ?? bot?.itemsStaleDays ?? 5;
  const staleOptions = botItemsStaleDayOptions.some((days) => days === staleDays)
    ? botItemsStaleDayOptions
    : [...botItemsStaleDayOptions, staleDays].sort((a, b) => a - b);
  const governanceFields = {
    ...(enabledDraft === null ? {} : { enabled: enabledDraft }),
    ...(notificationDraft === null ? {} : { notifications: notificationDraft }),
    ...(autoTidyDraft === null ? {} : { autoTidyMemoryEnabled: autoTidy !== "off" }),
    ...(autoTidyDraft === null || autoTidy === "off" ? {} : { autoTidyMode: autoTidy }),
    ...(autoTidy === "idle" && idleDraft !== null && idleMinutes !== null
      ? { autoTidyIdleMinutes: idleMinutes }
      : {}),
    ...(autoTidy === "daily" && dailyDraft !== null ? { autoTidyTimeOfDay: dailyTime } : {}),
  };
  const locked = busy || refreshing;
  const archived = bot?.archivedAt != null;
  const close = () => {
    if (navigation.isFocused() && navigation.canGoBack()) navigation.goBack();
  };
  const perform = async <A, E>(
    command: () => Promise<AtomCommandResult<A, E>>,
    success: (value: A) => void,
  ) => {
    setError(null);
    setBusy(true);
    const result = await command();
    setBusy(false);
    if (result._tag === "Success") success(result.value);
    else if (!isAtomCommandInterrupted(result)) {
      setError(
        errorDisplayMessage(squashAtomCommandFailure(result), messages) ??
          gt`The bot request failed.`,
      );
    }
  };
  const saveProfile = () =>
    void perform(
      () =>
        save({
          environmentId,
          input:
            bot === null
              ? {
                  ...governanceFields,
                  name: name.trim(),
                  soulMarkdown: soul,
                  memoryMarkdown: memory,
                }
              : {
                  botId: bot.id,
                  name: name.trim(),
                  ...governanceFields,
                  ...(staleDraft === null ? {} : { itemsStaleDays: staleDraft }),
                  ...(soulDraft === null ? {} : { soulMarkdown: soul }),
                },
        }),
      () => {
        setNameDraft(null);
        setSoulDraft(null);
        setEnabledDraft(null);
        setNotificationDraft(null);
        setAutoTidyDraft(null);
        setIdleDraft(null);
        setDailyDraft(null);
        setStaleDraft(null);
        if (bot === null) close();
      },
    );

  return (
    <>
      {bot ? (
        <View className="flex-row flex-wrap items-center gap-2">
          <BotAvatar icon={bot.icon} />
          {canOpen && !archived ? (
            <Button
              label={gt`Open chat`}
              tone="primary"
              disabled={locked}
              onPress={() => {
                setBusy(true);
                void openChat(environmentId, bot.id).then(() => setBusy(false));
              }}
            />
          ) : null}
          {canCreateThread && !archived ? (
            <Button
              label={gt`New chat`}
              disabled={locked}
              onPress={() =>
                void perform(
                  () => createThread({ environmentId, input: { botId: bot.id } }),
                  ({ threadId }) =>
                    selectDetail({ name: "Thread", params: { environmentId, threadId } }),
                )
              }
            />
          ) : null}
        </View>
      ) : null}

      {bot && archived ? <BotChats environmentId={environmentId} bot={bot} /> : null}
      {error ? (
        <AppText accessibilityRole="alert" className="text-danger-text">
          {error}
        </AppText>
      ) : null}
      <SettingsSection title={gt`Agent & Status`}>
        <View className="gap-3 px-4 py-3">
          <BotSettingSwitch
            label={gt({ context: "Bot status switch" })`Enabled`}
            description={gt`Pause look-around schedules, waits, automatic memory maintenance, and incoming channel events without archiving this bot.`}
            checked={enabled}
            disabled={!canSave || locked}
            onChange={setEnabledDraft}
          />
          <AppText className="font-t3-medium">{gt`Name`}</AppText>
          <AppTextInput
            accessibilityLabel={gt`Name`}
            className="min-h-11 rounded-xl bg-subtle px-3 text-base text-foreground"
            value={name}
            maxLength={120}
            editable={canSave && !busy}
            onChangeText={setNameDraft}
          />
        </View>
      </SettingsSection>
      <SettingsSection title={gt`Memory & Items`}>
        <View className="gap-3 px-4 py-3">
          <AppText className="font-t3-medium">{gt`Memory maintenance`}</AppText>
          <View className="flex-row flex-wrap gap-2">
            {(
              [
                ["off", gt`Off`],
                ["idle", gt`When idle`],
                ["daily", gt({ context: "bot memory maintenance" })`Daily`],
              ] as const
            ).map(([value, label]) => (
              <Chip
                key={value}
                label={label}
                selected={autoTidy === value}
                disabled={!canSave || locked}
                onPress={() => setAutoTidyDraft(value)}
              />
            ))}
          </View>
          {autoTidy === "idle" ? (
            <View className="gap-2">
              <AppText className="font-t3-medium">{gt`Idle minutes`}</AppText>
              <AppTextInput
                accessibilityLabel={gt`Idle minutes`}
                keyboardType="number-pad"
                className="min-h-11 rounded-xl bg-subtle px-3 text-base text-foreground"
                value={idleText}
                editable={canSave && !locked}
                onChangeText={setIdleDraft}
              />
              {idleMinutes === null ? (
                <AppText className="text-danger-text">{gt`Enter 5–1440 minutes.`}</AppText>
              ) : null}
            </View>
          ) : autoTidy === "daily" ? (
            <View className="gap-2">
              <AppText className="font-t3-medium">{gt`Daily time`}</AppText>
              <AppTextInput
                accessibilityLabel={gt`Daily time`}
                className="min-h-11 rounded-xl bg-subtle px-3 text-base text-foreground"
                value={dailyTime}
                maxLength={5}
                editable={canSave && !locked}
                onChangeText={setDailyDraft}
              />
              <AppText
                className={
                  !isBotAutoTidyTime(dailyTime) ? "text-danger-text" : "text-foreground-muted"
                }
              >
                {!isBotAutoTidyTime(dailyTime)
                  ? gt`Enter a 24-hour time in HH:MM format.`
                  : gt`Uses the server's local time.`}
              </AppText>
            </View>
          ) : null}
          {bot ? (
            <View className="gap-2">
              <AppText className="font-t3-medium">{gt`Mark items stale after`}</AppText>
              <View className="flex-row flex-wrap gap-2">
                {staleOptions.map((days) => (
                  <Chip
                    key={days}
                    label={botItemsStaleDayLabel(days, messages)}
                    selected={days === staleDays}
                    disabled={!canSave || locked}
                    onPress={() => setStaleDraft(days)}
                  />
                ))}
              </View>
            </View>
          ) : null}
        </View>
      </SettingsSection>
      <SettingsSection title={gt`Notifications`}>
        <View className="gap-3 px-4 py-3">
          <BotSettingSwitch
            label={gt`Mute notifications`}
            description={gt`Unread dots still appear.`}
            checked={notifications.muted}
            disabled={!canSave || locked}
            onChange={(muted) => setNotificationDraft({ ...notifications, muted })}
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
              onChange={(checked) => setNotificationDraft({ ...notifications, [key]: checked })}
            />
          ))}
        </View>
      </SettingsSection>
      <MarkdownInput
        filename="SOUL.md"
        value={soul}
        editable={canSave && !busy}
        onChange={setSoulDraft}
      />
      {bot === null ? (
        <MarkdownInput
          filename="MEMORY.md"
          value={memory}
          editable={canSave && !busy}
          onChange={setMemoryDraft}
        />
      ) : null}
      {canSave ? (
        <Button
          label={bot === null ? gt`Create bot` : gt`Save profile`}
          tone="primary"
          disabled={
            locked ||
            !name.trim() ||
            (autoTidy === "idle" && idleMinutes === null) ||
            (autoTidy === "daily" && !isBotAutoTidyTime(dailyTime)) ||
            botMarkdownBytes(soul) > BOT_MARKDOWN_LIMIT ||
            (bot === null
              ? botMarkdownBytes(memory) > BOT_MARKDOWN_LIMIT
              : nameDraft === null && soulDraft === null && !governanceDirty && staleDraft === null)
          }
          onPress={saveProfile}
        />
      ) : null}
      {bot ? (
        <>
          <BotToolsSection
            environmentId={environmentId}
            bot={bot}
            canSave={canSave && !locked}
            onSave={(toolOverrides) =>
              void perform(
                () =>
                  save({ environmentId, input: { botId: bot.id, name: bot.name, toolOverrides } }),
                () => {},
              )
            }
          />
          <MarkdownInput
            filename="MEMORY.md"
            value={memory}
            editable={canSaveMemory && !busy}
            onChange={setMemoryDraft}
          />
          <View className="flex-row flex-wrap gap-2">
            {canSaveMemory ? (
              <Button
                label={gt`Save memory`}
                disabled={
                  locked ||
                  memory === bot.memoryMarkdown ||
                  botMarkdownBytes(memory) > BOT_MARKDOWN_LIMIT
                }
                onPress={() =>
                  void perform(
                    () => storeMemory({ environmentId, input: { botId: bot.id, content: memory } }),
                    () => setMemoryDraft(null),
                  )
                }
              />
            ) : null}
            {canTidy ? (
              <Button
                label={gt`Tidy memory`}
                disabled={locked || memory !== bot.memoryMarkdown}
                onPress={() => {
                  setTidySummary(null);
                  void perform(
                    () => tidyMemory({ environmentId, input: { botId: bot.id } }),
                    ({ summary }) => {
                      setMemoryDraft(null);
                      setTidySummary(summary);
                    },
                  );
                }}
              />
            ) : null}
          </View>
          {bot.lastMemoryTidiedAt ? (
            <AppText className="text-sm text-foreground-muted">{gt`Last tidied: ${{ time: new Date(bot.lastMemoryTidiedAt).toLocaleString() }}`}</AppText>
          ) : null}
          {tidySummary ? (
            <AppText accessibilityLiveRegion="polite" className="text-sm text-foreground-muted">
              {tidySummary}
            </AppText>
          ) : null}
          <Button
            label={revisionsOpen ? gt`Hide memory revisions` : gt`Show memory revisions`}
            tone="text"
            onPress={() => setRevisionsOpen(!revisionsOpen)}
          />
          {revisionsOpen ? (
            <View className="gap-2">
              {bot.memoryRevisions.length === 0 ? (
                <AppText className="text-foreground-muted">{gt`No memory revisions yet`}</AppText>
              ) : null}
              {bot.memoryRevisions.map((revision) => (
                <View
                  key={revision.id}
                  className="flex-row flex-wrap items-center justify-between gap-2 rounded-xl bg-subtle p-3"
                >
                  <View className="min-w-0 shrink">
                    <AppText>{new Date(revision.updatedAt).toLocaleString()}</AppText>
                    <AppText className="text-sm text-foreground-muted">{gt`${{ bytes: revision.bytes }} B`}</AppText>
                  </View>
                  {canRestore ? (
                    <Button
                      label={gt`Restore`}
                      size="compact"
                      disabled={locked}
                      onPress={() =>
                        void perform(
                          () =>
                            restore({
                              environmentId,
                              input: { botId: bot.id, revisionId: revision.id },
                            }),
                          () => setMemoryDraft(null),
                        )
                      }
                    />
                  ) : null}
                </View>
              ))}
            </View>
          ) : null}
          <BotFilesSection environmentId={environmentId} botId={bot.id} />
          <BotTrackedItems environmentId={environmentId} botId={bot.id} archived={archived} />
          {!archived ? <BotChats environmentId={environmentId} bot={bot} /> : null}
          <BotItems environmentId={environmentId} botId={bot.id} />
          <BotWaits environmentId={environmentId} botId={bot.id} />
          <BotSchedules environmentId={environmentId} bot={bot} />
          <BotFeishuSection environmentId={environmentId} botId={bot.id} />
          <BotLinearSection environmentId={environmentId} botId={bot.id} />
          {canArchive || canDelete ? (
            <SettingsSection
              title={gt`Danger zone`}
              footer={gt`Archiving hides this bot from the sidebar. Its existing chats stay available.`}
            >
              <View className="flex-row flex-wrap gap-2 px-4 py-3">
                {canArchive ? (
                  <Button
                    label={archived ? gt`Unarchive` : gt`Archive`}
                    disabled={locked}
                    onPress={() =>
                      void perform(
                        () =>
                          archive({ environmentId, input: { botId: bot.id, archived: !archived } }),
                        close,
                      )
                    }
                  />
                ) : null}
                {canDelete ? (
                  <Button
                    label={gt`Delete`}
                    tone="danger"
                    disabled={locked}
                    onPress={() =>
                      Dialog.confirm({
                        title: gt`Delete this bot?`,
                        message: gt`The bot configuration, files, and memory will be permanently deleted. Its chats will remain.`,
                        confirmText: gt`Delete bot`,
                        destructive: true,
                        onConfirm: () =>
                          void perform(
                            () => remove({ environmentId, input: { botId: bot.id } }),
                            close,
                          ),
                      })
                    }
                  />
                ) : null}
              </View>
            </SettingsSection>
          ) : null}
        </>
      ) : null}
    </>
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
    <View className="flex-row items-start justify-between gap-3">
      <View className="min-w-0 flex-1">
        <AppText className="font-t3-medium">{label}</AppText>
        {description ? <AppText className="text-foreground-muted">{description}</AppText> : null}
      </View>
      <ThemedSwitch
        accessibilityLabel={label}
        value={checked}
        disabled={disabled}
        onValueChange={onChange}
      />
    </View>
  );
}

function MarkdownInput({
  filename,
  value,
  editable,
  onChange,
}: {
  filename: string;
  value: string;
  editable: boolean;
  onChange: (value: string) => void;
}) {
  const gt = useGT();
  const bytes = botMarkdownBytes(value);
  return (
    <View className="gap-2">
      <View className="flex-row flex-wrap justify-between gap-2">
        <AppText className="font-mono font-t3-medium">{filename}</AppText>
        <AppText
          className={
            bytes > BOT_MARKDOWN_LIMIT
              ? "text-sm text-danger-text"
              : "text-sm text-foreground-muted"
          }
        >{gt`${{ bytes }} B / 32 KiB`}</AppText>
      </View>
      <AppTextInput
        accessibilityLabel={filename}
        multiline
        textAlignVertical="top"
        autoCapitalize="none"
        autoCorrect={false}
        className="min-h-32 rounded-xl bg-subtle px-3 py-3 font-mono text-base text-foreground"
        value={value}
        editable={editable}
        onChangeText={onChange}
      />
    </View>
  );
}
