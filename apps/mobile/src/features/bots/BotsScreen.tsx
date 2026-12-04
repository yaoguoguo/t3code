import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation } from "@react-navigation/native";
import type { BotId, EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { RowPressable } from "../../components/ui/RowPressable";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { useProjects } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useWorkspaceEnvironments } from "../../state/workspace";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { selectBotEnvironment } from "./botEnvironment";
import { BotAvatar } from "./BotAvatar";
import { useOpenBotChat } from "./useOpenBotChat";

export function BotsScreen() {
  const gt = useGT();
  const navigation = useNavigation();
  const environments = useWorkspaceEnvironments();
  const [selected, setSelected] = useState<EnvironmentId | null>(null);
  const { connected, environmentId } = selectBotEnvironment(environments, selected);
  const [filter, setFilter] = useState<"active" | "archived">("active");
  const selectedLabel =
    environments.find((entry) => entry.environmentId === environmentId)?.environmentLabel ??
    environmentId;
  const canCreate = useAtomValue(serverEnvironment.botsUpsert.permissionAtom(environmentId));
  const edit = (botId?: BotId) => {
    if (environmentId === null) return;
    setSelected(environmentId);
    navigation.dispatch(StackActions.push("SettingsBotEditor", { environmentId, botId }));
  };

  return (
    <SettingsScreen
      title={gt`Bots`}
      actions={[
        {
          accessibilityLabel: gt`New bot`,
          icon: "plus",
          disabled: !canCreate || environmentId === null,
          onPress: () => edit(),
        },
      ]}
      menus={
        connected.length > 1 ||
        (connected.length > 0 && !connected.some((entry) => entry.environmentId === environmentId))
          ? [
              {
                title: gt`Environment`,
                icon: "desktopcomputer",
                items: connected.map((entry) => ({
                  id: entry.environmentId,
                  title: entry.environmentLabel,
                  selected: entry.environmentId === environmentId,
                  onPress: () => {
                    setSelected(entry.environmentId);
                    setFilter("active");
                  },
                })),
              },
            ]
          : []
      }
    >
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        className="flex-1"
        contentContainerClassName="gap-4 px-5 py-4"
      >
        {selectedLabel ? (
          <AppText className="text-sm text-foreground-muted">{selectedLabel}</AppText>
        ) : null}
        {environmentId !== null ? (
          <>
            <SegmentedControl
              options={[
                { value: "active", label: gt({ context: "bot status filter" })`Active` },
                { value: "archived", label: gt({ context: "bot status filter" })`Archived` },
              ]}
              selected={filter}
              onSelect={setFilter}
            />
            <BotList environmentId={environmentId} archived={filter === "archived"} onEdit={edit} />
          </>
        ) : (
          <AppText className="text-foreground-muted">{gt`No environment connected`}</AppText>
        )}
      </ScreenScrollView>
    </SettingsScreen>
  );
}

function BotList({
  environmentId,
  archived,
  onEdit,
}: {
  environmentId: EnvironmentId;
  archived: boolean;
  onEdit: (botId: BotId) => void;
}) {
  const gt = useGT();
  const projects = useProjects();
  const bots = useEnvironmentQuery(serverEnvironment.botsLive({ environmentId, input: {} }));
  const canOpen = useAtomValue(
    serverEnvironment.botsOpenPrimaryThread.permissionAtom(environmentId),
  );
  const open = useOpenBotChat();
  const [opening, setOpening] = useState<BotId | null>(null);
  const shown = bots.data?.bots.filter((bot) => (bot.archivedAt !== null) === archived) ?? [];

  return (
    <View className="gap-2">
      {bots.error ? (
        <AppText className="text-danger-text" accessibilityRole="alert">
          {bots.error}
        </AppText>
      ) : null}
      {bots.data === null && bots.error === null ? (
        <AppText className="text-foreground-muted">{gt`Loading bots…`}</AppText>
      ) : null}
      {bots.data !== null && shown.length === 0 ? (
        <AppText className="text-foreground-muted">
          {archived ? gt`No archived bots` : gt`No active bots`}
        </AppText>
      ) : null}
      {shown.map((bot) => {
        const project = projects.find(
          (entry) => entry.environmentId === environmentId && entry.id === bot.defaultProjectId,
        );
        return (
          <View key={bot.id} className="flex-row items-center gap-2 rounded-xl bg-subtle px-2">
            <BotAvatar icon={bot.icon} />
            <RowPressable
              accessibilityRole="button"
              className="min-w-0 flex-1 px-2 py-3"
              onPress={() => onEdit(bot.id)}
            >
              <AppText className="font-t3-medium" numberOfLines={2}>
                {bot.name}
              </AppText>
              <AppText className="text-sm text-foreground-muted" numberOfLines={1}>
                {project?.title ??
                  (bot.defaultProjectId === null ? gt`No linked project` : gt`Unavailable project`)}
              </AppText>
            </RowPressable>
            {canOpen && !archived ? (
              <Button
                label={gt`Open chat`}
                accessibilityLabel={gt`Open chat for ${{ name: bot.name }}`}
                size="compact"
                disabled={opening !== null}
                loading={opening === bot.id}
                onPress={() => {
                  setOpening(bot.id);
                  void open(environmentId, bot.id).then(() => setOpening(null));
                }}
              />
            ) : null}
          </View>
        );
      })}
    </View>
  );
}
