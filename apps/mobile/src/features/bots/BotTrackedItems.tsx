import { useAtomValue } from "@effect/atom-react";
import {
  botItemSnoozeLabels,
  botItemSnoozeUntil,
  botTrackedItemActorLabels,
  botTrackedItemEventLabels,
  botTrackedItemEventText,
  botTrackedItemExternalUrl,
  botTrackedItemFilterLabels,
  botTrackedItemFilters,
  botTrackedItemStatusLabels,
  matchesBotTrackedItemFilter,
  type BotTrackedItemFilter,
} from "@t3tools/client-runtime/bots";
import {
  ThreadId,
  type BotId,
  type BotTrackedItemSummary,
  type EnvironmentId,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { AppText, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { SettingsSection } from "../settings/components/SettingsSection";

type Target = { environmentId: EnvironmentId; botId: BotId; archived: boolean };
const inputClass = "min-h-11 rounded-xl bg-subtle px-3 py-2 text-base text-foreground";

export function BotTrackedItems(props: Target) {
  const { environmentId, botId } = props;
  const gt = useGT();
  const messages = useMessages();
  const query = useEnvironmentQuery(
    serverEnvironment.botTrackedItems({ environmentId, input: { botId, includeClosed: true } }),
  );
  const canCreate = useAtomValue(
    serverEnvironment.botsCreateTrackedItem.permissionAtom(environmentId),
  );
  const create = useAtomCommand(serverEnvironment.botsCreateTrackedItem);
  const [filter, setFilter] = useState<BotTrackedItemFilter>("all");
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [pending, setPending] = useState(false);
  const items = query.data?.items ?? [];
  const visible = items.filter((item) => matchesBotTrackedItemFilter(item, filter));
  async function submit() {
    if (pending || !title.trim()) return;
    setPending(true);
    const result = await create({
      environmentId,
      input: { botId, title: title.trim(), body: details },
    });
    setPending(false);
    if (result._tag === "Success") {
      setCreating(false);
      setTitle("");
      setDetails("");
      setFilter("all");
      setSelected(result.value.item.id);
    }
  }
  return (
    <SettingsSection title={gt`Tracked items`}>
      <View className="gap-3 px-4 py-3">
        {canCreate && !creating ? (
          <View className="items-start">
            <Button size="compact" label={gt`New item`} onPress={() => setCreating(true)} />
          </View>
        ) : null}
        {canCreate && creating ? (
          <View className="gap-2">
            <AppTextInput
              className={inputClass}
              accessibilityLabel={gt`Item title`}
              placeholder={gt`Item title`}
              maxLength={240}
              value={title}
              onChangeText={setTitle}
              editable={!pending}
            />
            <AppTextInput
              className={inputClass}
              accessibilityLabel={gt`Item details`}
              placeholder={gt`Item details`}
              multiline
              maxLength={32_768}
              value={details}
              onChangeText={setDetails}
              editable={!pending}
            />
            <View className="flex-row flex-wrap gap-2">
              <Button
                size="compact"
                tone="primary"
                label={gt`Create item`}
                disabled={pending || !title.trim()}
                onPress={() => void submit()}
              />
              <Button
                size="compact"
                label={gt`Cancel`}
                disabled={pending}
                onPress={() => setCreating(false)}
              />
            </View>
          </View>
        ) : null}
        <View className="flex-row flex-wrap gap-2">
          {botTrackedItemFilters.map((value) => (
            <Chip
              key={value}
              selected={filter === value}
              onPress={() => setFilter(value)}
              label={`${messages(botTrackedItemFilterLabels[value])} ${items.filter((item) => matchesBotTrackedItemFilter(item, value)).length}`}
            />
          ))}
        </View>
        {query.error ? (
          <>
            <AppText accessibilityRole="alert" className="text-danger-text">
              {query.error}
            </AppText>
            <Button size="compact" label={gt`Retry`} onPress={query.refresh} />
          </>
        ) : null}
        {query.data === null && !query.error ? (
          <AppText className="text-foreground-muted">{gt`Loading tracked items…`}</AppText>
        ) : null}
        {query.data !== null && visible.length === 0 ? (
          <AppText className="text-foreground-muted">
            {items.length === 0 ? gt`No tracked items yet.` : gt`No items in this view.`}
          </AppText>
        ) : null}
      </View>
      {visible.map((item) => (
        <View key={item.id} className="gap-2 border-t border-border-subtle px-4 py-3">
          <Pressable
            className="min-h-11 justify-center gap-1 active:opacity-70"
            accessibilityRole="button"
            accessibilityState={{ expanded: selected === item.id }}
            onPress={() => setSelected(selected === item.id ? null : item.id)}
          >
            <AppText className="font-t3-medium">{`#${item.number} ${item.title}`}</AppText>
            <View className="flex-row flex-wrap gap-2">
              <Chip size="small" label={messages(botTrackedItemStatusLabels[item.status])} />
              {item.isStale ? <Chip size="small" label={gt`Stale`} /> : null}
              {item.isSnoozed ? <Chip size="small" label={gt`Snoozed`} /> : null}
              {item.closedAt !== null ? <Chip size="small" label={gt`Closed`} /> : null}
            </View>
          </Pressable>
          {selected === item.id ? <ItemTimeline {...props} item={item} /> : null}
        </View>
      ))}
    </SettingsSection>
  );
}

function ItemTimeline({
  environmentId,
  botId,
  archived,
  item,
}: Target & { item: BotTrackedItemSummary }) {
  const gt = useGT();
  const messages = useMessages();
  const selectDetail = useSelectWorkspaceDetail();
  const target = { environmentId, input: { botId, itemId: item.id } };
  const query = useEnvironmentQuery(serverEnvironment.botTrackedItemDetail(target));
  const canComment = useAtomValue(
    serverEnvironment.botsCommentTrackedItem.permissionAtom(environmentId),
  );
  const canSnooze = useAtomValue(
    serverEnvironment.botsSnoozeTrackedItem.permissionAtom(environmentId),
  );
  const canClose = useAtomValue(
    serverEnvironment.botsCloseTrackedItem.permissionAtom(environmentId),
  );
  const comment = useAtomCommand(serverEnvironment.botsCommentTrackedItem);
  const snooze = useAtomCommand(serverEnvironment.botsSnoozeTrackedItem);
  const close = useAtomCommand(serverEnvironment.botsCloseTrackedItem);
  const [body, setBody] = useState("");
  const [wake, setWake] = useState(true);
  const [pending, setPending] = useState(false);
  const [snoozeOptions, setSnoozeOptions] = useState(false);
  const current = query.data?.item ?? item;
  const wakeBot = wake && !archived;
  const closed = current.closedAt !== null;
  const formatDate = (iso: string) => new Date(iso).toLocaleString();
  async function perform(command: () => Promise<unknown>) {
    if (pending) return;
    setPending(true);
    await command();
    setPending(false);
  }
  function openThread(threadId: ThreadId) {
    selectDetail({ name: "Thread", params: { environmentId, threadId } });
  }
  function setSnooze(snoozedUntil: string | null) {
    void perform(async () => {
      const result = await snooze({ ...target, input: { ...target.input, snoozedUntil } });
      if (result._tag === "Success") setSnoozeOptions(false);
    });
  }
  return (
    <View className="gap-3">
      {current.body ? <AppText>{current.body}</AppText> : null}
      {current.sourceThreadId !== null ? (
        <View className="items-start">
          <Button
            size="compact"
            label={gt`Source thread`}
            onPress={() => {
              if (current.sourceThreadId !== null) openThread(current.sourceThreadId);
            }}
          />
        </View>
      ) : null}
      {current.links.map((link) => {
        const url = botTrackedItemExternalUrl(link.ref);
        const label = link.label ?? link.ref;
        if (link.kind !== "thread" && url === null) return <AppText key={link.id}>{label}</AppText>;
        return (
          <Pressable
            key={link.id}
            accessibilityRole="link"
            className="min-h-11 justify-center"
            onPress={() => {
              if (link.kind === "thread") openThread(ThreadId.make(link.ref));
              else if (url !== null) void tryOpenExternalUrl(url);
            }}
          >
            <AppText className="underline">{label}</AppText>
          </Pressable>
        );
      })}
      <View className="flex-row flex-wrap gap-2">
        {canSnooze && !closed ? (
          current.isSnoozed ? (
            <Button
              size="compact"
              label={gt`Unsnooze`}
              disabled={pending}
              onPress={() => setSnooze(null)}
            />
          ) : (
            <Button
              size="compact"
              label={gt`Snooze`}
              disabled={pending}
              onPress={() => setSnoozeOptions(!snoozeOptions)}
            />
          )
        ) : null}
        {canClose ? (
          <Button
            size="compact"
            label={closed ? gt`Reopen item` : gt`Close item`}
            disabled={pending}
            onPress={() =>
              void perform(() => close({ ...target, input: { ...target.input, closed: !closed } }))
            }
          />
        ) : null}
      </View>
      {canSnooze && !closed && !current.isSnoozed && snoozeOptions ? (
        <View className="flex-row flex-wrap gap-2">
          {(Object.keys(botItemSnoozeLabels) as (keyof typeof botItemSnoozeLabels)[]).map(
            (duration) => (
              <Button
                size="compact"
                key={duration}
                label={messages(botItemSnoozeLabels[duration])}
                disabled={pending}
                onPress={() => setSnooze(botItemSnoozeUntil(duration, Date.now()))}
              />
            ),
          )}
        </View>
      ) : null}
      <AppText className="font-t3-medium">{gt`Collaboration timeline`}</AppText>
      {query.error ? (
        <>
          <AppText accessibilityRole="alert" className="text-danger-text">
            {query.error}
          </AppText>
          <Button size="compact" label={gt`Retry`} onPress={query.refresh} />
        </>
      ) : null}
      {query.data === null && !query.error ? (
        <AppText className="text-foreground-muted">{gt`Loading timeline…`}</AppText>
      ) : null}
      {query.data?.events.map((event) => {
        const text = botTrackedItemEventText(event, messages, formatDate);
        return (
          <View key={event.id} className="gap-1 border-t border-border-subtle pt-2">
            <View className="flex-row flex-wrap gap-2">
              <AppText className="font-t3-medium">
                {messages(botTrackedItemActorLabels[event.actor])}
              </AppText>
              {event.kind === "snoozed" && event.body === "" ? null : (
                <AppText className="text-foreground-muted">
                  {messages(botTrackedItemEventLabels[event.kind])}
                </AppText>
              )}
            </View>
            {text ? <AppText>{text}</AppText> : null}
            <AppText className="text-xs text-foreground-muted">
              {formatDate(event.createdAt)}
            </AppText>
          </View>
        );
      })}
      {canComment ? (
        <View className="gap-2">
          <AppTextInput
            className={inputClass}
            accessibilityLabel={gt`Owner reply`}
            placeholder={gt`Write a decision or reply…`}
            multiline
            maxLength={8000}
            value={body}
            onChangeText={setBody}
            editable={!pending}
          />
          {!archived ? (
            <View className="flex-row flex-wrap items-center gap-2">
              <ThemedSwitch
                accessibilityLabel={gt`Wake bot`}
                value={wake}
                disabled={pending}
                onValueChange={setWake}
              />
              <AppText>{gt`Wake bot`}</AppText>
            </View>
          ) : null}
          <View className="items-start">
            <Button
              size="compact"
              tone="primary"
              label={wakeBot ? gt`Reply & wake bot` : gt`Post reply`}
              disabled={pending || !body.trim()}
              onPress={() => {
                if (!body.trim()) return;
                void perform(async () => {
                  const result = await comment({
                    ...target,
                    input: { ...target.input, body: body.trim(), wakeBot },
                  });
                  if (result._tag === "Success") setBody("");
                });
              }}
            />
          </View>
        </View>
      ) : null}
    </View>
  );
}
