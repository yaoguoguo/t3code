import { botHasToolOverride, withBotToolOverride } from "@t3tools/client-runtime/bots";
import type { BotSummary, EnvironmentId, ThreadToolOverrides } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { useEnvironmentServerConfig } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { SettingsSection } from "../settings/components/SettingsSection";

interface RowProps {
  name: string;
  enabled: boolean;
  settingsEnabled: boolean;
  custom: boolean;
  disabled: boolean;
  labels: readonly string[];
  description?: string | undefined;
  onChange: (enabled: boolean) => void;
}

function ToolRow({
  name,
  enabled,
  settingsEnabled,
  custom,
  disabled,
  labels,
  description,
  onChange,
}: RowProps) {
  const gt = useGT();
  return (
    <View className="gap-1 border-b border-border px-4 py-3">
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <AppText className="min-w-0 flex-1 font-t3-medium">{name}</AppText>
        {custom ? (
          <Button
            label={gt`Reset`}
            accessibilityLabel={gt`Reset ${{ name }}`}
            disabled={disabled}
            onPress={() => onChange(settingsEnabled)}
          />
        ) : null}
        <ThemedSwitch
          accessibilityLabel={name}
          value={enabled}
          disabled={disabled}
          onValueChange={onChange}
        />
      </View>
      {description ? (
        <AppText textRole="footnote" numberOfLines={2} className="text-foreground-muted">
          {description}
        </AppText>
      ) : null}
      <View className="flex-row flex-wrap items-center gap-1">
        {labels.map((label) => (
          <Chip key={label} label={label} size="small" />
        ))}
        <Chip label={custom ? gt`Custom` : gt`Inherited`} size="small" />
      </View>
    </View>
  );
}

export function BotToolsSection({
  environmentId,
  bot,
  canSave,
  onSave,
}: {
  environmentId: EnvironmentId;
  bot: BotSummary;
  canSave: boolean;
  onSave: (overrides: ThreadToolOverrides | null) => void;
}) {
  const gt = useGT();
  const [search, setSearch] = useState("");
  const tools = useEnvironmentQuery(
    serverEnvironment.toolsList({
      environmentId,
      input: { botId: bot.id, projectId: bot.defaultProjectId ?? undefined },
    }),
  );
  const providers = useEnvironmentServerConfig(environmentId)?.providers;
  const servers = tools.data?.mcpServers ?? [];
  const skills = tools.data?.skills ?? [];
  const needle = search.trim().toLowerCase();
  const filtered =
    skills.length > 6 && needle
      ? skills.filter(
          (skill) =>
            skill.name.toLowerCase().includes(needle) ||
            skill.description?.toLowerCase().includes(needle),
        )
      : skills;
  const disabled = !canSave || tools.isPending || tools.error !== null;
  function rowProps(
    kind: keyof ThreadToolOverrides,
    row: Pick<RowProps, "name" | "enabled" | "settingsEnabled">,
  ) {
    return {
      ...row,
      disabled,
      custom: botHasToolOverride(bot.toolOverrides, kind, row.name),
      onChange: (enabled: boolean) => {
        if (!disabled)
          onSave(
            withBotToolOverride(bot.toolOverrides, kind, row.name, enabled, row.settingsEnabled),
          );
      },
    };
  }
  const enabledServers = servers.filter((row) => row.enabled).length;
  const enabledSkills = skills.filter((row) => row.enabled).length;
  return (
    <View className="gap-3">
      <AppText
        accessibilityRole="header"
        className="font-t3-semibold"
      >{gt`Tools & Skills`}</AppText>
      {tools.error ? (
        <View className="items-start gap-2">
          <AppText accessibilityRole="alert" className="text-danger-text">
            {tools.error}
          </AppText>
          <Button label={gt`Retry`} onPress={tools.refresh} />
        </View>
      ) : null}
      {tools.data ? (
        <>
          <SettingsSection title={gt`MCP servers: ${{ count: enabledServers }} enabled`}>
            {servers.length === 0 ? (
              <AppText className="px-4 py-3 text-foreground-muted">{gt`No MCP servers are configured for this environment.`}</AppText>
            ) : (
              servers.map((server) => (
                <ToolRow
                  key={server.name}
                  {...rowProps("mcpServers", server)}
                  description={server.summary}
                  labels={[
                    ...(server.transport ? [server.transport] : []),
                    server.definedBy === "project" ? gt`Project` : gt`Settings`,
                  ]}
                />
              ))
            )}
          </SettingsSection>
          <SettingsSection title={gt`Skills: ${{ count: enabledSkills }} enabled`}>
            {skills.length > 6 ? (
              <AppTextInput
                accessibilityLabel={gt`Search skills`}
                placeholder={gt`Search skills`}
                className="min-h-11 px-4 text-base text-foreground"
                value={search}
                onChangeText={setSearch}
              />
            ) : null}
            {filtered.length === 0 ? (
              <AppText className="px-4 py-3 text-foreground-muted">
                {skills.length === 0
                  ? gt`No skills were discovered for this bot.`
                  : gt`No matching skills.`}
              </AppText>
            ) : (
              filtered.map((skill) => (
                <ToolRow
                  key={skill.name}
                  {...rowProps("skills", skill)}
                  description={skill.description}
                  labels={[
                    ...new Set(
                      skill.providers.map(
                        (id) =>
                          providers?.find((provider) => provider.instanceId === id)?.displayName ??
                          id,
                      ),
                    ),
                  ]}
                />
              ))
            )}
          </SettingsSection>
        </>
      ) : tools.error === null ? (
        <AppText className="text-foreground-muted">{gt`Loading tools and skills…`}</AppText>
      ) : null}
    </View>
  );
}
