import { BOT_MARKDOWN_LIMIT, botMarkdownBytes } from "@t3tools/client-runtime/bots";
import type {
  BotUpsertInput,
  EnvironmentId,
  ModelSelection,
  ProviderInteractionMode,
  RuntimeMode,
} from "@t3tools/contracts";
import { pickModelSelection } from "@t3tools/shared/model";
import { useGT, useMessages } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import { useId, type ReactNode } from "react";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { useProjects } from "~/state/entities";
import { useEnvironmentProviders } from "~/state/environments";
import { EMPTY_SERVER_PROVIDERS } from "~/state/server";
import { runtimeModeConfig, runtimeModeOptions } from "../chat/runtimeModeConfig";
import { Button } from "../ui/button";
import { CollapsibleTrigger } from "../ui/collapsible";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { resolveBotModelOptions } from "./BotFields.logic";

export const botCardClass = "min-w-0 space-y-3 rounded-xl border border-border/70 bg-card/50 p-4";

export type BotDefaults = Pick<
  BotUpsertInput,
  "defaultProjectId" | "modelSelection" | "runtimeMode" | "interactionMode"
>;
const modelKey = (model: ModelSelection) => JSON.stringify([model.instanceId, model.model]);
const inherit = "";

export function BotDefaultsFields({
  environmentId,
  value,
  disabled,
  update,
}: {
  environmentId: EnvironmentId;
  value: BotDefaults;
  disabled: boolean;
  update: (patch: BotDefaults) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const projects = useProjects().filter(
    (project) =>
      project.environmentId === environmentId && project.archivedAt == null && !project.isScratch,
  );
  const settings = useEnvironmentSettings(environmentId);
  const providers = useEnvironmentProviders().get(environmentId) ?? EMPTY_SERVER_PROVIDERS;
  const {
    defaultProjectId: projectId,
    modelSelection: model,
    runtimeMode: runtime,
    interactionMode: interaction,
  } = value;
  const projectOptions = projects.map((project) => ({ value: project.id, label: project.title }));
  const selectedProject = projects.find((project) => project.id === projectId);
  const { options: modelOptions, fallbackOption } = resolveBotModelOptions({
    providers,
    settings,
    projectId: projectId ?? null,
    projectWorkspaceRoot: selectedProject?.workspaceRoot ?? null,
    selectedModel: model ?? null,
  });
  const models = [
    ...(fallbackOption
      ? [{ value: modelKey(fallbackOption.selection), label: fallbackOption.label }]
      : []),
    ...modelOptions.map((entry) => ({
      value: modelKey(entry.selection),
      label: entry.label,
    })),
  ];

  return (
    <>
      <BotSelect
        label={gt`Default project`}
        value={projectId ?? inherit}
        options={[
          { value: inherit, label: gt`No linked project` },
          ...projectOptions,
          ...(projectId && !projectOptions.some((option) => option.value === projectId)
            ? [{ value: projectId, label: gt`Unavailable project` }]
            : []),
        ]}
        disabled={disabled}
        onChange={(value) => {
          const project = projects.find((entry) => entry.id === value);
          update({ defaultProjectId: project?.id ?? null });
        }}
      />
      <BotSelect
        label={gt`Default model`}
        value={model ? modelKey(model) : inherit}
        options={[{ value: inherit, label: gt`Inherit project default` }, ...models]}
        disabled={disabled}
        onChange={(value) => {
          const next = modelOptions.find((entry) => modelKey(entry.selection) === value)?.selection;
          if (value === inherit) update({ modelSelection: null });
          else if (next)
            update({ modelSelection: pickModelSelection(model, next.instanceId, next.model) });
        }}
      />
      <BotSelect<RuntimeMode | "">
        label={gt`Runtime mode`}
        value={runtime ?? inherit}
        options={[
          { value: inherit, label: gt`Inherit` },
          ...runtimeModeOptions.map((mode) => ({
            value: mode,
            label: messages(runtimeModeConfig[mode].label),
          })),
        ]}
        disabled={disabled}
        onChange={(value) => update({ runtimeMode: value || null })}
      />
      <BotSelect<ProviderInteractionMode | "">
        label={gt`Interaction mode`}
        value={interaction ?? inherit}
        options={[
          { value: inherit, label: gt`Inherit` },
          { value: "default", label: gt({ context: "interaction mode" })`Default` },
          { value: "plan", label: gt({ context: "interaction mode" })`Plan` },
        ]}
        disabled={disabled}
        onChange={(value) => update({ interactionMode: value || null })}
      />
    </>
  );
}

export function BotDisclosure({ children }: { children: ReactNode }) {
  return (
    <CollapsibleTrigger render={<Button size="sm" variant="ghost" />}>
      <ChevronDownIcon className="in-aria-expanded:rotate-180" />
      {children}
    </CollapsibleTrigger>
  );
}

export function BotSelect<V extends string>({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string;
  value: V;
  options: readonly { value: V; label: string }[];
  disabled: boolean;
  onChange: (value: V) => void;
}) {
  return (
    <div className="min-w-0 space-y-1.5">
      <span className="block text-sm font-medium">{label}</span>
      <Select
        value={value}
        disabled={disabled}
        onValueChange={(next) => {
          if (next !== null) onChange(next);
        }}
      >
        <SelectTrigger aria-label={label}>
          <SelectValue>{options.find((option) => option.value === value)?.label}</SelectValue>
        </SelectTrigger>
        <SelectPopup>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    </div>
  );
}

export function MarkdownField({
  name,
  action,
  value,
  readOnly,
  onChange,
}: {
  name: string;
  action?: ReactNode;
  value: string;
  readOnly: boolean;
  onChange: (value: string) => void;
}) {
  const gt = useGT();
  const id = useId();
  const bytes = botMarkdownBytes(value);
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <label htmlFor={id} className="font-mono text-sm font-medium">
          {name}
        </label>
        <span
          id={`${id}-bytes`}
          className={
            bytes > BOT_MARKDOWN_LIMIT
              ? "text-xs text-destructive-foreground"
              : "text-xs text-muted-foreground"
          }
        >
          {gt`${{ bytes }} B / 32 KiB`}
        </span>
        {action}
      </div>
      <div className="font-mono">
        <Textarea
          id={id}
          aria-describedby={`${id}-bytes`}
          aria-invalid={bytes > BOT_MARKDOWN_LIMIT}
          value={value}
          rows={6}
          readOnly={readOnly}
          spellCheck={false}
          onChange={(event) => onChange(event.target.value)}
        />
      </div>
    </div>
  );
}
