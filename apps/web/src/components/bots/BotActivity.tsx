import { Link } from "@tanstack/react-router";
import { useAtomValue } from "@effect/atom-react";
import {
  botItemBuckets,
  botItemBucketLabels,
  botScheduleRunLabels,
  lookAroundInput,
  newLookAroundDraft,
} from "@t3tools/client-runtime/bots";
import type {
  BotId,
  BotItemBucket,
  BotSummary,
  EnvironmentId,
  ProjectId,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { ListChecksIcon } from "lucide-react";
import { useId, useState } from "react";

import { useClientSettings, useEnvironmentSettings } from "~/hooks/useSettings";
import { providerInstanceEntriesFor } from "~/providerInstances";
import { useProjects } from "~/state/entities";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { formatDateTimeTimestamp } from "~/timestampFormat";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { scheduledTaskDefaultModel } from "../settings/scheduledTasksSettings.logic";
import { botCardClass } from "./BotFields";

type BotActivityProps = { environmentId: EnvironmentId; botId: BotId };

export function BotLiveItems({ environmentId, botId }: BotActivityProps) {
  const gt = useGT();
  const messages = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const query = useEnvironmentQuery(
    serverEnvironment.botItems({ environmentId, input: { botId } }),
    messages,
  );
  const [bucket, setBucket] = useState<BotItemBucket | "all">("all");
  const items = query.data?.items ?? [];
  const visible = bucket === "all" ? items : items.filter((item) => item.bucket === bucket);
  return (
    <section className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button size="sm" variant="outline" disabled={query.isPending} onClick={query.refresh}>
          <T>Refresh</T>
        </Button>
      </div>
      <div
        className="flex flex-wrap gap-1.5"
        role="group"
        aria-label={gt`Filter live threads & workers`}
      >
        {(["all", ...botItemBuckets] as const).map((key) => {
          const label = key === "all" ? gt`All` : messages(botItemBucketLabels[key]);
          const count =
            key === "all" ? items.length : items.filter((item) => item.bucket === key).length;
          return (
            <Button
              key={key}
              size="sm"
              variant={bucket === key ? "secondary" : "outline"}
              aria-pressed={bucket === key}
              onClick={() => setBucket(key)}
            >
              {label} <span className="tabular-nums text-muted-foreground">{count}</span>
            </Button>
          );
        })}
      </div>
      {query.error ? (
        <p role="alert" className="text-sm text-destructive-foreground">
          {query.error}
        </p>
      ) : null}
      {query.data === null && !query.error ? (
        <p role="status" className="text-sm text-muted-foreground">
          <T>Loading bot items…</T>
        </p>
      ) : null}
      {query.data !== null && visible.length === 0 ? (
        <Empty size="compact">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ListChecksIcon />
            </EmptyMedia>
            <EmptyTitle>
              <T>No items in this view</T>
            </EmptyTitle>
            <EmptyDescription>
              <T>Bot threads and worker activity will appear here.</T>
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : null}
      <ul className="space-y-2">
        {visible.map((item) => {
          const title = item.title || (item.kind === "worker" ? gt`Worker` : gt`Thread`);
          return (
            <li
              key={item.id}
              className="min-w-0 space-y-1 rounded-lg border border-border/70 bg-card/50 px-3 py-2.5"
            >
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                {item.threadId !== null && item.remoteEnvironmentId === null ? (
                  <Link
                    to="/$environmentId/$threadId"
                    params={{
                      environmentId,
                      threadId: item.threadId,
                    }}
                    className="font-medium wrap-anywhere hover:underline"
                  >
                    {title}
                  </Link>
                ) : item.threadId !== null && item.remoteEnvironmentId !== null ? (
                  <Link
                    to="/linked/$viaEnvironmentId/$linkedEnvironmentId/$linkedThreadId"
                    params={{
                      viaEnvironmentId: environmentId,
                      linkedEnvironmentId: item.remoteEnvironmentId,
                      linkedThreadId: item.threadId,
                    }}
                    className="font-medium wrap-anywhere hover:underline"
                  >
                    {title}
                  </Link>
                ) : (
                  <span className="font-medium wrap-anywhere">{title}</span>
                )}
                <Badge variant="secondary">{messages(botItemBucketLabels[item.bucket])}</Badge>
                {item.remoteEnvironmentId !== null ? (
                  <Badge variant="outline">
                    <T>Remote worker</T>
                  </Badge>
                ) : null}
                {item.hasPendingRequest || item.pendingRequestKind !== null ? (
                  <Badge variant="outline">
                    <T>Pending request</T>
                  </Badge>
                ) : null}
                {item.hasProposedPlan ? (
                  <Badge variant="outline">
                    <T>Proposed plan</T>
                  </Badge>
                ) : null}
                {item.pullRequests.map((pr) => (
                  <Badge variant="outline" key={pr.url ?? pr.number} title={pr.title ?? undefined}>
                    {`#${pr.number} · ${pr.state}`}
                  </Badge>
                ))}
              </div>
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                {item.branch ? (
                  <span className="font-mono wrap-anywhere">{item.branch}</span>
                ) : null}
                {item.worktreePath ? (
                  <span className="font-mono wrap-anywhere">{item.worktreePath}</span>
                ) : null}
                <time dateTime={item.updatedAt}>
                  {formatDateTimeTimestamp(item.updatedAt, timestampFormat)}
                </time>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function BotSchedules({
  environmentId,
  bot,
}: {
  environmentId: EnvironmentId;
  bot: BotSummary;
}) {
  const messages = useMessages();
  const [adding, setAdding] = useState(false);
  const canSave = useAtomValue(serverEnvironment.upsertScheduledTask.permissionAtom(environmentId));
  const query = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
    messages,
  );
  const tasks = query.data?.tasks.filter((task) => task.botId === bot.id);
  return (
    <section className={botCardClass}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">
          <T>Look-around schedules</T>
        </h3>
        <div className="flex flex-wrap gap-2">
          {canSave && bot.archivedAt === null && !adding ? (
            <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
              <T>Add look-around</T>
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="outline"
            render={<Link to="/settings/scheduled-tasks" search={{ environmentId }} />}
          >
            <T>Manage schedules</T>
          </Button>
        </div>
      </div>
      {adding && canSave && bot.archivedAt === null ? (
        <LookAroundForm environmentId={environmentId} bot={bot} onClose={() => setAdding(false)} />
      ) : null}
      {query.error ? (
        <p role="alert" className="text-sm text-destructive-foreground">
          {query.error}
        </p>
      ) : null}
      {tasks === undefined && !query.error ? (
        <p role="status" className="text-sm text-muted-foreground">
          <T>Loading schedules…</T>
        </p>
      ) : null}
      {tasks?.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <T>No schedules are bound to this bot.</T>
        </p>
      ) : null}
      <ul className="divide-y">
        {tasks?.map((task) => (
          <li key={task.id} className="space-y-1 py-2">
            <p className="text-sm font-medium wrap-anywhere">{task.title}</p>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="secondary">{task.enabled ? <T>Enabled</T> : <T>Paused</T>}</Badge>
              {task.readOnly ? (
                <Badge variant="outline">
                  <T>Read-only</T>
                </Badge>
              ) : null}
              <span className="text-xs text-muted-foreground">
                {messages(botScheduleRunLabels[task.lastRunStatus])}
              </span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function LookAroundForm({
  bot,
  environmentId,
  onClose,
}: {
  bot: BotSummary;
  environmentId: EnvironmentId;
  onClose: () => void;
}) {
  const gt = useGT();
  const projects = useProjects().filter(
    (project) =>
      project.environmentId === environmentId && project.archivedAt == null && !project.isScratch,
  );
  const settings = useEnvironmentSettings(environmentId);
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? [];
  const upsert = useAtomCommand(serverEnvironment.upsertScheduledTask, {
    label: "add Bot look-around",
  });
  const [draft, setDraft] = useState(newLookAroundDraft);
  const [projectId, setProjectId] = useState<ProjectId | null>(null);
  const [pending, setPending] = useState(false);
  const readOnlyId = useId();
  const project = projects.find(
    (entry) => entry.id === (bot.defaultProjectId ?? projectId ?? projects[0]?.id),
  );
  const model =
    project === undefined
      ? null
      : scheduledTaskDefaultModel(
          settings,
          project,
          providerInstanceEntriesFor(providers, settings, project.id),
        );
  const input = lookAroundInput(bot, project?.id ?? null, model, draft, "web");
  return (
    <form
      className="space-y-3 rounded-lg border p-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (input === null || pending) return;
        setPending(true);
        void upsert({ environmentId, input }).then((result) => {
          setPending(false);
          if (result._tag === "Success") onClose();
        });
      }}
    >
      <label className="block space-y-1 text-sm">
        <T>Title</T>
        <Input
          required
          value={draft.title}
          onChange={(event) => setDraft({ ...draft, title: event.target.value })}
        />
      </label>
      <label className="block space-y-1 text-sm">
        <T>Prompt</T>
        <Textarea
          required
          rows={3}
          value={draft.prompt}
          placeholder={gt`Check open work and notify me only if something needs attention.`}
          onChange={(event) => setDraft({ ...draft, prompt: event.target.value })}
        />
      </label>
      {bot.defaultProjectId === null && projects.length > 0 ? (
        <Select
          value={project?.id ?? ""}
          onValueChange={(value) =>
            setProjectId(projects.find((entry) => entry.id === value)?.id ?? null)
          }
        >
          <SelectTrigger aria-label={gt`Project`}>
            <SelectValue>{project?.title}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {projects.map((entry) => (
              <SelectItem key={entry.id} value={entry.id}>
                {entry.title}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      ) : null}
      {project === undefined ? (
        <p className="text-sm text-muted-foreground">
          <T>Choose an active project to schedule this bot.</T>
        </p>
      ) : null}
      {project !== undefined && bot.modelSelection === null && model === null ? (
        <p className="text-sm text-muted-foreground">
          <T>No model is available for this project.</T>
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={draft.mode}
          onValueChange={(mode) => {
            if (mode === "fixed_time" || mode === "interval") setDraft({ ...draft, mode });
          }}
        >
          <SelectTrigger aria-label={gt`Schedule`}>
            <SelectValue>
              {draft.mode === "fixed_time" ? gt`Daily at` : gt`Every N minutes`}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup>
            <SelectItem value="fixed_time">
              <T>Daily at</T>
            </SelectItem>
            <SelectItem value="interval">
              <T>Every N minutes</T>
            </SelectItem>
          </SelectPopup>
        </Select>
        {draft.mode === "fixed_time" ? (
          <Input
            type="time"
            required
            aria-label={gt`Time of day`}
            className="w-auto"
            value={draft.timeOfDay}
            onChange={(event) => setDraft({ ...draft, timeOfDay: event.target.value })}
          />
        ) : (
          <Input
            type="number"
            min={1}
            required
            aria-label={gt`Interval minutes`}
            className="w-24"
            value={draft.intervalMinutes}
            onChange={(event) => setDraft({ ...draft, intervalMinutes: event.target.value })}
          />
        )}
      </div>
      <div className="flex items-center gap-2">
        <Switch
          id={readOnlyId}
          checked={draft.readOnly}
          onCheckedChange={(readOnly) => setDraft({ ...draft, readOnly })}
        />
        <label htmlFor={readOnlyId} className="text-sm">
          <T>Read-only look-around</T>
        </label>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" type="submit" disabled={pending || input === null}>
          <T>Create schedule</T>
        </Button>
        <Button size="sm" type="button" variant="outline" disabled={pending} onClick={onClose}>
          <T>Cancel</T>
        </Button>
      </div>
    </form>
  );
}
