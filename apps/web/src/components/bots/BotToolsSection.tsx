import { useAtomValue } from "@effect/atom-react";
import { type BotSummary, type EnvironmentId, type ThreadToolOverrides } from "@t3tools/contracts";
import { botHasToolOverride, withBotToolOverride } from "@t3tools/client-runtime/bots";
import { T, useGT } from "gt-react";
import { useState, type ReactNode } from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Switch } from "~/components/ui/switch";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { botCardClass } from "./BotFields";

interface ToolRowProps {
  name: string;
  enabled: boolean;
  settingsEnabled: boolean;
  custom: boolean;
  disabled: boolean;
  description?: string | undefined;
  children: ReactNode;
  onChange: (enabled: boolean) => void;
}

function ToolRow({
  name,
  enabled,
  settingsEnabled,
  custom,
  disabled,
  description,
  children,
  onChange,
}: ToolRowProps) {
  const gt = useGT();
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 border-t border-border py-3">
      <div className="min-w-0 flex-1 basis-40 space-y-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="min-w-0 font-medium wrap-anywhere">{name}</span>
          {children}
          <Badge variant={custom ? "info" : "outline"}>
            {custom ? <T>Custom</T> : <T>Inherited</T>}
          </Badge>
        </div>
        {description ? (
          <p className="line-clamp-2 text-xs break-all text-muted-foreground">{description}</p>
        ) : null}
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {custom ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label={gt`Reset ${{ name }}`}
            disabled={disabled}
            onClick={() => onChange(settingsEnabled)}
          >
            <T>Reset</T>
          </Button>
        ) : null}
        <Switch
          aria-label={name}
          checked={enabled}
          disabled={disabled}
          onCheckedChange={onChange}
        />
      </div>
    </li>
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
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId));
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
  const enabledServers = servers.filter((row) => row.enabled).length;
  const enabledSkills = skills.filter((row) => row.enabled).length;
  const disabled = !canSave || tools.isPending || tools.error !== null;
  function rowProps(
    kind: keyof ThreadToolOverrides,
    row: Pick<ToolRowProps, "name" | "enabled" | "settingsEnabled">,
  ) {
    return {
      ...row,
      custom: botHasToolOverride(bot.toolOverrides, kind, row.name),
      disabled,
      onChange: (enabled: boolean) => {
        if (!disabled)
          onSave(
            withBotToolOverride(bot.toolOverrides, kind, row.name, enabled, row.settingsEnabled),
          );
      },
    };
  }
  return (
    <section className={botCardClass} aria-label={gt`Tools & Skills`}>
      <div className="space-y-1">
        <h3 className="text-sm font-semibold">
          <T>Tools &amp; Skills</T>
        </h3>
        {tools.data ? (
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span>{gt`MCP servers: ${{ count: enabledServers }} enabled`}</span>
            <span>{gt`Skills: ${{ count: enabledSkills }} enabled`}</span>
          </div>
        ) : null}
      </div>
      {tools.error ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <p role="alert" className="text-destructive-foreground">
            {tools.error}
          </p>
          <Button size="sm" variant="outline" onClick={tools.refresh}>
            <T>Retry</T>
          </Button>
        </div>
      ) : null}
      {tools.data ? (
        <>
          <div className="space-y-2">
            <h4 className="text-sm font-medium">
              <T>MCP servers</T>
            </h4>
            {servers.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                <T>
                  No MCP servers are configured for this environment.{" "}
                  <a
                    className="underline underline-offset-2"
                    href="https://github.com/pingdotgg/t3code/blob/main/docs/user/tools.md"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Set up an MCP server
                  </a>
                  .
                </T>
              </p>
            ) : (
              <ul className="text-sm">
                {servers.map((server) => (
                  <ToolRow
                    key={server.name}
                    {...rowProps("mcpServers", server)}
                    description={server.summary}
                  >
                    {server.transport ? (
                      <Badge variant="secondary">{server.transport}</Badge>
                    ) : null}
                    <Badge variant="secondary">
                      {server.definedBy === "project" ? <T>Project</T> : <T>Settings</T>}
                    </Badge>
                  </ToolRow>
                ))}
              </ul>
            )}
          </div>
          <div className="space-y-2">
            <h4 className="text-sm font-medium">
              <T>Skills</T>
            </h4>
            {skills.length > 6 ? (
              <Input
                type="search"
                aria-label={gt`Search skills`}
                placeholder={gt`Search skills`}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            ) : null}
            {filtered.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {skills.length === 0 ? (
                  <T>No skills were discovered for this bot.</T>
                ) : (
                  <T>No matching skills.</T>
                )}
              </p>
            ) : (
              <ul className="text-sm">
                {filtered.map((skill) => (
                  <ToolRow
                    key={skill.name}
                    {...rowProps("skills", skill)}
                    description={skill.description}
                  >
                    {skill.providers.map((id) => (
                      <span
                        key={id}
                        className="min-w-0 max-w-full truncate rounded-sm bg-muted px-1 text-xs text-muted-foreground"
                      >
                        {providers?.find((provider) => provider.instanceId === id)?.displayName ??
                          id}
                      </span>
                    ))}
                  </ToolRow>
                ))}
              </ul>
            )}
          </div>
        </>
      ) : tools.error === null ? (
        <p role="status" className="text-sm text-muted-foreground">
          <T>Loading tools and skills…</T>
        </p>
      ) : null}
    </section>
  );
}
