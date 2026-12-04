import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import {
  botItemBuckets,
  botItemBucketLabels,
  botScheduleRunLabels,
  botThreadDisplayTitle,
  botThreadStatusLabels,
  botWaitKindLabels,
  botWaitStatusLabels,
  lookAroundInput,
  newLookAroundDraft,
} from "@t3tools/client-runtime/bots";
import {
  AuthOrchestrationOperateScope,
  type BotId,
  type BotItemBucket,
  type BotSummary,
  type EnvironmentId,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { AppText, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { useEnvironmentServerConfig, useProjects } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { SettingsSection } from "../settings/components/SettingsSection";
import { scheduledTaskDefaultModel } from "../settings/scheduledTaskDraft";
import { openSettings } from "../settings/settings-navigation";

type BotActivityProps = { environmentId: EnvironmentId; botId: BotId };

export function BotWaits({ environmentId, botId }: BotActivityProps) {
  const gt = useGT();
  const messages = useMessages();
  const [cancelling, setCancelling] = useState(false);
  const query = useEnvironmentQuery(
    serverEnvironment.botWaits({ environmentId, input: { botId } }),
  );
  const canCancel = useAtomValue(serverEnvironment.botsCancelWait.permissionAtom(environmentId));
  const cancel = useAtomCommand(serverEnvironment.botsCancelWait);
  const cancelWait = async (waitId: string) => {
    setCancelling(true);
    await cancel({ environmentId, input: { botId, waitId } }).finally(() => setCancelling(false));
  };

  return (
    <SettingsSection title={gt`Waits`}>
      {query.error ? (
        <View className="items-start gap-2 px-4 py-2">
          <AppText accessibilityRole="alert" className="text-sm text-danger-text">
            {query.error}
          </AppText>
          <Button size="compact" label={gt`Retry`} onPress={query.refresh} />
        </View>
      ) : null}
      {query.data === null && !query.error ? (
        <AppText className="px-4 py-2 text-sm text-foreground-muted">{gt`Loading waits…`}</AppText>
      ) : null}
      {query.data?.waits.length === 0 ? (
        <AppText className="px-4 py-2 text-sm text-foreground-muted">{gt`No active waits`}</AppText>
      ) : null}
      {query.data?.waits.map((wait) => (
        <View key={wait.id} className="gap-2 border-t border-border-subtle px-4 py-3">
          <AppText className="font-t3-medium">{wait.label}</AppText>
          <View className="flex-row flex-wrap items-center gap-2">
            <Chip size="small" label={messages(botWaitKindLabels[wait.kind])} />
            <Chip size="small" label={messages(botWaitStatusLabels[wait.status])} />
            {wait.itemNumber != null ? (
              <Chip size="small" label={gt`Item #${{ number: wait.itemNumber }}`} />
            ) : null}
          </View>
          <AppText className="text-xs text-foreground-muted">
            {wait.kind === "timer"
              ? gt`Wake time: ${{ time: new Date(wait.wakeAt).toLocaleString() }}`
              : gt`Deadline: ${{ time: new Date(wait.wakeAt).toLocaleString() }}`}
          </AppText>
          {canCancel && wait.status === "waiting" ? (
            <View className="items-start">
              <Button
                size="compact"
                label={gt`Cancel wait`}
                disabled={cancelling}
                onPress={() => void cancelWait(wait.id)}
              />
            </View>
          ) : null}
        </View>
      ))}
    </SettingsSection>
  );
}

export function BotChats({
  environmentId,
  bot,
}: {
  environmentId: EnvironmentId;
  bot: BotSummary;
}) {
  const gt = useGT();
  const messages = useMessages();
  const selectDetail = useSelectWorkspaceDetail();
  const query = useEnvironmentQuery(
    serverEnvironment.botThreads({ environmentId, input: { botId: bot.id } }),
  );
  const canUnarchive = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const unarchive = useAtomCommand(threadEnvironment.unarchive, { label: "unarchive Bot chat" });
  const [unarchiving, setUnarchiving] = useState<ThreadId | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "active" | "archived">("all");
  const threads = query.data?.threads ?? [];
  const activeCount = threads.filter((thread) => thread.archivedAt === null).length;
  const filters = [
    { key: "all", label: gt`All`, count: threads.length },
    { key: "active", label: gt({ context: "bot status filter" })`Active`, count: activeCount },
    {
      key: "archived",
      label: gt({ context: "bot status filter" })`Archived`,
      count: threads.length - activeCount,
    },
  ] as const;
  const searchTerm = search.trim().toLocaleLowerCase();
  const visible = threads.filter(
    (thread) =>
      (filter === "all" || (thread.archivedAt === null) === (filter === "active")) &&
      (!searchTerm ||
        thread.title.toLocaleLowerCase().includes(searchTerm) ||
        thread.latestMessageExcerpt?.toLocaleLowerCase().includes(searchTerm)),
  );
  const restore = async (threadId: ThreadId) => {
    setUnarchiving(threadId);
    const result = await unarchive({ environmentId, input: { threadId } });
    setUnarchiving(null);
    if (result._tag === "Success") query.refresh();
  };
  return (
    <SettingsSection title={gt`Chats`}>
      <View className="gap-2 px-4 py-2">
        <View className="flex-row flex-wrap items-center gap-2">
          {filters.map(({ key, label, count }) => (
            <Chip
              key={key}
              label={gt`${{ label }} ${{ count }}`}
              selected={filter === key}
              onPress={() => setFilter(key)}
            />
          ))}
          <Button
            size="compact"
            label={gt`Refresh`}
            disabled={query.isPending}
            onPress={query.refresh}
          />
        </View>
        <AppTextInput
          className="min-h-11 rounded-xl bg-subtle px-3 text-base text-foreground"
          accessibilityLabel={gt`Search chats`}
          placeholder={gt`Search chats`}
          value={search}
          onChangeText={setSearch}
        />
      </View>
      {query.error ? (
        <AppText accessibilityRole="alert" className="px-4 py-2 text-sm text-danger-text">
          {query.error}
        </AppText>
      ) : null}
      {query.data === null && !query.error ? (
        <AppText className="px-4 py-2 text-sm text-foreground-muted">{gt`Loading chats…`}</AppText>
      ) : null}
      {query.data !== null && visible.length === 0 ? (
        <AppText className="px-4 py-2 text-sm text-foreground-muted">
          {threads.length === 0 ? gt`No chats yet` : gt`No matching chats`}
        </AppText>
      ) : null}
      {visible.map((thread) => {
        const title =
          botThreadDisplayTitle(thread, bot.name) ??
          (thread.isPrimary ? gt`Primary chat` : gt`Untitled chat`);
        return (
          <View key={thread.id} className="gap-2 border-t border-border-subtle px-4 py-3">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={title}
              className="min-h-11 justify-center gap-1 active:opacity-70"
              onPress={() =>
                selectDetail({ name: "Thread", params: { environmentId, threadId: thread.id } })
              }
            >
              <AppText className="font-t3-medium" numberOfLines={2}>
                {title}
              </AppText>
              {thread.latestMessageExcerpt && thread.latestMessageExcerpt !== title ? (
                <AppText numberOfLines={1} className="text-xs text-foreground-muted">
                  {thread.latestMessageExcerpt}
                </AppText>
              ) : null}
              <AppText className="text-xs text-foreground-muted">
                {new Date(thread.updatedAt).toLocaleString()}
              </AppText>
            </Pressable>
            <View className="flex-row flex-wrap items-center gap-2">
              <Chip size="small" label={messages(botThreadStatusLabels[thread.status])} />
              {thread.isPrimary ? <Chip size="small" label={gt`Primary`} /> : null}
              {thread.readOnly ? <Chip size="small" label={gt`Read-only`} /> : null}
              {thread.settled ? <Chip size="small" label={gt`Settled`} /> : null}
              {thread.archivedAt !== null ? (
                <>
                  <Chip size="small" label={gt({ context: "bot status" })`Archived`} />
                  {canUnarchive ? (
                    <Button
                      size="compact"
                      label={gt`Unarchive`}
                      disabled={unarchiving !== null}
                      onPress={() => void restore(thread.id)}
                    />
                  ) : null}
                </>
              ) : null}
            </View>
          </View>
        );
      })}
    </SettingsSection>
  );
}

export function BotItems({ environmentId, botId }: BotActivityProps) {
  const gt = useGT();
  const messages = useMessages();
  const selectDetail = useSelectWorkspaceDetail();
  const query = useEnvironmentQuery(
    serverEnvironment.botItems({ environmentId, input: { botId } }),
  );
  const [bucket, setBucket] = useState<BotItemBucket | "all">("all");
  const items = query.data?.items ?? [];
  const visible = bucket === "all" ? items : items.filter((item) => item.bucket === bucket);
  return (
    <SettingsSection title={gt`Live threads & workers`}>
      <View className="items-start px-4 py-2">
        <Button
          label={gt`Refresh`}
          size="compact"
          disabled={query.isPending}
          onPress={query.refresh}
        />
      </View>
      <View className="flex-row flex-wrap gap-2 px-4 py-2">
        {(["all", ...botItemBuckets] as const).map((key) => {
          const label = key === "all" ? gt`All` : messages(botItemBucketLabels[key]);
          const count =
            key === "all" ? items.length : items.filter((item) => item.bucket === key).length;
          return (
            <Chip
              key={key}
              label={`${label} ${count}`}
              selected={key === bucket}
              onPress={() => setBucket(key)}
            />
          );
        })}
      </View>
      {query.error ? (
        <AppText accessibilityRole="alert" className="px-4 py-2 text-sm text-danger-text">
          {query.error}
        </AppText>
      ) : null}
      {query.data === null && !query.error ? (
        <AppText className="px-4 py-2 text-sm text-foreground-muted">{gt`Loading bot items…`}</AppText>
      ) : null}
      {query.data !== null && visible.length === 0 ? (
        <AppText className="px-4 py-2 text-sm text-foreground-muted">{gt`No items in this view.`}</AppText>
      ) : null}
      {visible.map((item) => {
        const threadId = item.threadId;
        const title = item.title || (item.kind === "worker" ? gt`Worker` : gt`Thread`);
        const row = (
          <View className="gap-1 border-t border-border-subtle px-4 py-3">
            <AppText className="font-t3-medium" numberOfLines={2}>
              {title}
            </AppText>
            <View className="flex-row flex-wrap gap-2">
              <Chip size="small" label={messages(botItemBucketLabels[item.bucket])} />
              {item.remoteEnvironmentId !== null ? (
                <Chip size="small" label={gt`Remote worker`} />
              ) : null}
              {item.hasPendingRequest || item.pendingRequestKind !== null ? (
                <Chip size="small" label={gt`Pending request`} />
              ) : null}
              {item.hasProposedPlan ? <Chip size="small" label={gt`Proposed plan`} /> : null}
              {item.pullRequests.map((pr) => (
                <Chip
                  size="small"
                  key={pr.url ?? pr.number}
                  label={`#${pr.number} · ${pr.state}`}
                />
              ))}
            </View>
            {item.branch ? (
              <AppText numberOfLines={1} className="font-mono text-xs text-foreground-muted">
                {item.branch}
              </AppText>
            ) : null}
            {item.worktreePath ? (
              <AppText numberOfLines={1} className="font-mono text-xs text-foreground-muted">
                {item.worktreePath}
              </AppText>
            ) : null}
            <AppText className="text-xs text-foreground-muted">
              {new Date(item.updatedAt).toLocaleString()}
            </AppText>
          </View>
        );
        return threadId === null ? (
          <View key={item.id}>{row}</View>
        ) : (
          <Pressable
            key={item.id}
            accessibilityRole="button"
            accessibilityLabel={title}
            className="active:opacity-70"
            onPress={() =>
              selectDetail({
                name: "Thread",
                params: {
                  environmentId: item.remoteEnvironmentId ?? environmentId,
                  threadId,
                },
              })
            }
          >
            {row}
          </Pressable>
        );
      })}
    </SettingsSection>
  );
}

export function BotSchedules({
  environmentId,
  bot,
}: {
  environmentId: EnvironmentId;
  bot: BotSummary;
}) {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useNavigation();
  const [adding, setAdding] = useState(false);
  const canSave = useAtomValue(serverEnvironment.upsertScheduledTask.permissionAtom(environmentId));
  const query = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
  );
  const tasks = query.data?.tasks.filter((task) => task.botId === bot.id);
  return (
    <SettingsSection title={gt`Schedules`}>
      <View className="flex-row flex-wrap gap-2 px-4 py-2">
        {canSave && bot.archivedAt === null && !adding ? (
          <Button size="compact" label={gt`Add look-around`} onPress={() => setAdding(true)} />
        ) : null}
        <Button
          size="compact"
          label={gt`Manage schedules`}
          onPress={() => openSettings(navigation, "SettingsScheduledTasks")}
        />
      </View>
      {adding && canSave && bot.archivedAt === null ? (
        <LookAroundForm environmentId={environmentId} bot={bot} onClose={() => setAdding(false)} />
      ) : null}
      {query.error ? (
        <AppText accessibilityRole="alert" className="px-4 py-2 text-sm text-danger-text">
          {query.error}
        </AppText>
      ) : null}
      {tasks === undefined && !query.error ? (
        <AppText className="px-4 py-2 text-sm text-foreground-muted">{gt`Loading schedules…`}</AppText>
      ) : null}
      {tasks?.length === 0 ? (
        <AppText className="px-4 py-2 text-sm text-foreground-muted">{gt`No schedules are bound to this bot.`}</AppText>
      ) : null}
      {tasks?.map((task, index) => (
        <View
          key={task.id}
          className={
            index === 0 ? "gap-1 px-4 py-3" : "gap-1 border-t border-border-subtle px-4 py-3"
          }
        >
          <AppText className="font-t3-medium" numberOfLines={2}>
            {task.title}
          </AppText>
          <View className="flex-row flex-wrap gap-2">
            <Chip size="small" label={task.enabled ? gt`Enabled` : gt`Paused`} />
            {task.readOnly ? <Chip size="small" label={gt`Read-only`} /> : null}
            <Chip size="small" label={messages(botScheduleRunLabels[task.lastRunStatus])} />
          </View>
        </View>
      ))}
    </SettingsSection>
  );
}

function LookAroundForm({
  environmentId,
  bot,
  onClose,
}: {
  environmentId: EnvironmentId;
  bot: BotSummary;
  onClose: () => void;
}) {
  const gt = useGT();
  const projects = useProjects().filter(
    (project) =>
      project.environmentId === environmentId && project.archivedAt == null && !project.isScratch,
  );
  const config = useEnvironmentServerConfig(environmentId);
  const upsert = useAtomCommand(serverEnvironment.upsertScheduledTask, {
    label: "add Bot look-around",
  });
  const [draft, setDraft] = useState(newLookAroundDraft);
  const [projectId, setProjectId] = useState<ProjectId | null>(null);
  const [pending, setPending] = useState(false);
  const project = projects.find(
    (entry) => entry.id === (bot.defaultProjectId ?? projectId ?? projects[0]?.id),
  );
  const model = project === undefined ? null : scheduledTaskDefaultModel(config, project);
  const input = lookAroundInput(bot, project?.id ?? null, model, draft, "mobile");
  const inputClass = "min-h-11 rounded-xl bg-subtle px-3 text-base text-foreground";
  return (
    <View className="gap-3 border-t border-border-subtle px-4 py-3">
      <AppText className="font-t3-medium">{gt`Title`}</AppText>
      <AppTextInput
        className={inputClass}
        accessibilityLabel={gt`Title`}
        value={draft.title}
        onChangeText={(title) => setDraft({ ...draft, title })}
      />
      <AppText className="font-t3-medium">{gt`Prompt`}</AppText>
      <AppTextInput
        className={inputClass}
        accessibilityLabel={gt`Prompt`}
        multiline
        placeholder={gt`Check open work and notify me only if something needs attention.`}
        value={draft.prompt}
        onChangeText={(prompt) => setDraft({ ...draft, prompt })}
      />
      {bot.defaultProjectId === null && projects.length > 0 ? (
        <View className="gap-2">
          <AppText className="font-t3-medium">{gt`Project`}</AppText>
          <View className="flex-row flex-wrap gap-2">
            {projects.map((entry) => (
              <Chip
                key={entry.id}
                label={entry.title}
                selected={entry.id === project?.id}
                onPress={() => setProjectId(entry.id)}
              />
            ))}
          </View>
        </View>
      ) : null}
      {project === undefined ? (
        <AppText>{gt`Choose an active project to schedule this bot.`}</AppText>
      ) : null}
      {project !== undefined && bot.modelSelection === null && model === null ? (
        <AppText>{gt`No model is available for this project.`}</AppText>
      ) : null}
      <View className="flex-row flex-wrap gap-2">
        <Chip
          label={gt`Daily at`}
          selected={draft.mode === "fixed_time"}
          onPress={() => setDraft({ ...draft, mode: "fixed_time" })}
        />
        <Chip
          label={gt`Every N minutes`}
          selected={draft.mode === "interval"}
          onPress={() => setDraft({ ...draft, mode: "interval" })}
        />
      </View>
      {draft.mode === "fixed_time" ? (
        <AppTextInput
          className={inputClass}
          accessibilityLabel={gt`Time of day`}
          placeholder={gt`HH:MM`}
          value={draft.timeOfDay}
          onChangeText={(timeOfDay) => setDraft({ ...draft, timeOfDay })}
        />
      ) : (
        <AppTextInput
          className={inputClass}
          accessibilityLabel={gt`Interval minutes`}
          keyboardType="number-pad"
          value={draft.intervalMinutes}
          onChangeText={(intervalMinutes) => setDraft({ ...draft, intervalMinutes })}
        />
      )}
      <View className="flex-row items-center justify-between gap-2">
        <AppText className="shrink">{gt`Read-only look-around`}</AppText>
        <ThemedSwitch
          accessibilityLabel={gt`Read-only look-around`}
          value={draft.readOnly}
          onValueChange={(readOnly) => setDraft({ ...draft, readOnly })}
        />
      </View>
      <View className="flex-row flex-wrap gap-2">
        <Button
          label={gt`Create schedule`}
          size="compact"
          tone="primary"
          disabled={pending || input === null}
          onPress={() => {
            if (input === null || pending) return;
            setPending(true);
            void upsert({ environmentId, input }).then((result) => {
              setPending(false);
              if (result._tag === "Success") onClose();
            });
          }}
        />
        <Button label={gt`Cancel`} size="compact" disabled={pending} onPress={onClose} />
      </View>
    </View>
  );
}
