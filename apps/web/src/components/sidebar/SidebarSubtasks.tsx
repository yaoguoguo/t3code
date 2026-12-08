import { useParams } from "@tanstack/react-router";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { formatSubagentDisplayTitle } from "@t3tools/client-runtime/state/subagent-display";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { OrchestrationV2ThreadSubtask, ProjectId, ScopedThreadRef } from "@t3tools/contracts";
import { part, plural, T, useGT, useMessages } from "gt-react";
import {
  CheckIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CircleDashedIcon,
  CirclePauseIcon,
  ListTreeIcon,
  ShieldQuestionIcon,
  MessageCircleQuestionIcon,
} from "lucide-react";
import { useId, useState } from "react";
import { cn } from "~/lib/utils";
import { useChildThreadInputs, useProjects, useQuietThreadShell } from "../../state/entities";
import { useLinkedThreadOpener } from "../../state/linkedThreadView";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentQuery } from "../../state/query";
import { useUiStateStore } from "../../uiStateStore";
import { threadRelationshipStatusLabel } from "../chat/ThreadRelationshipIcon";
import { ProjectFavicon } from "../ProjectFavicon";
import { Button } from "../ui/button";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";
import { useSidebarMobile } from "../ui/sidebar";

type Task = OrchestrationV2ThreadSubtask;
type Attention = "approval" | "input";

export const SIDEBAR_TREE_BRANCH =
  "relative list-none ps-3.5 before:pointer-events-none before:absolute before:inset-s-0 before:top-0 before:rounded-es-md before:border-s before:border-b before:border-sidebar-foreground/25 after:pointer-events-none after:absolute after:inset-s-0 after:inset-y-0 after:border-s after:border-sidebar-foreground/25 last:after:hidden";

export function useSidebarSubtasks(
  parent: ScopedThreadRef,
  summary: EnvironmentThreadShell["source"]["subtaskSummary"],
  { defaultExpanded = false }: { defaultExpanded?: boolean } = {},
) {
  const key = scopedThreadKey(parent);
  const expanded = useUiStateStore(
    (state) =>
      summary !== undefined && (state.subtaskThreadExpansionOverrides.get(key) ?? defaultExpanded),
  );
  const id = useId();
  const gt = useGT();
  const inputs = useChildThreadInputs(summary ? parent : null);
  if (!summary) return null;

  const attention = new Map<string, Attention>();
  for (const child of inputs) {
    const direct = child.delegatedFrom
      ? child.delegatedFrom.environmentId === parent.environmentId &&
        child.delegatedFrom.threadId === parent.threadId
      : child.environmentId === parent.environmentId &&
        child.lineage.relationshipToParent === "subagent" &&
        child.lineage.parentThreadId === parent.threadId;
    if (direct) {
      const childKey = scopedThreadKey(scopeThreadRef(child.environmentId, child.id));
      attention.set(childKey, child.hasPendingApprovals ? "approval" : "input");
    }
  }
  for (const task of summary.attention ?? []) attention.set(task.id, task.kind);
  const { count } = summary;
  const label = gt`${plural({ count }, { one: part`${{ count }} subtask`, other: part`${{ count }} subtasks` })}`;
  return {
    parent,
    key,
    id,
    expanded,
    defaultExpanded,
    label,
    attention,
    revision: summary.revision + ":" + count,
  };
}

type SidebarSubtaskState = NonNullable<ReturnType<typeof useSidebarSubtasks>>;

export function SidebarSubtaskToggle(props: { tasks: SidebarSubtaskState; className?: string }) {
  const { tasks, className } = props;
  return (
    <button
      type="button"
      aria-label={tasks.label}
      aria-expanded={tasks.expanded}
      aria-controls={tasks.id}
      data-sidebar-action-for={tasks.key}
      className={cn(
        "inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-sm text-icon-muted hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        className,
      )}
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        useUiStateStore.getState().toggleSubtaskThread(tasks.key, tasks.defaultExpanded);
      }}
    >
      <ChevronRightIcon aria-hidden className={cn("size-3.5", tasks.expanded && "rotate-90")} />
    </button>
  );
}

export function SidebarSubtaskSummary({ tasks }: { tasks: SidebarSubtaskState }) {
  const gt = useGT();
  const approvalCount = [...tasks.attention.values()].filter((kind) => kind === "approval").length;
  return (
    <>
      <ListTreeIcon aria-hidden className="size-3 shrink-0" />
      <span className="shrink-0">{tasks.label}</span>
      {tasks.attention.size > 0 && (
        <span className="truncate text-warning-foreground">
          · {approvalCount || tasks.attention.size}{" "}
          {approvalCount
            ? gt({ context: "thread status: needs approval" })`Approval`
            : gt({ context: "thread status: needs user input" })`Input`}
        </span>
      )}
    </>
  );
}

function target(parent: ScopedThreadRef, task: Task) {
  return (
    task.remoteChild ??
    (task.childThreadId && scopeThreadRef(parent.environmentId, task.childThreadId))
  );
}

function priority(status: string) {
  if (status === "failed") return 0;
  if (status === "running" || status === "waiting" || status === "pending") return 1;
  return 2;
}

function TaskRow(props: {
  parent: ScopedThreadRef;
  parentProjectId: ProjectId;
  showProjectContext?: boolean | undefined;
  task: Task;
  revision: string;
  attention: Attention | undefined;
  onNavigate: (ref: ScopedThreadRef) => void;
}) {
  const { parent, task, attention } = props;
  const [detailOpen, setDetailOpen] = useState(false);
  const gt = useGT();
  const m = useMessages();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const childRef = target(parent, task);
  const shell = useQuietThreadShell(childRef);
  const projects = useProjects();
  const project =
    shell && (props.showProjectContext || shell.projectId !== props.parentProjectId)
      ? projects.find(
          (project) =>
            project.environmentId === shell.environmentId &&
            project.id === shell.projectId &&
            project.isScratch !== true,
        )
      : undefined;
  const branch = shell?.branch;
  const selected = useParams({
    strict: false,
    select: (params) =>
      !!childRef &&
      params.environmentId === childRef.environmentId &&
      params.threadId === childRef.threadId,
  });
  const title = formatSubagentDisplayTitle(task.title || shell?.title || gt`Subagent`);
  const remote = useLinkedThreadOpener(parent, task.remoteChild, title);
  const query = useEnvironmentQuery(
    detailOpen
      ? orchestrationEnvironment.threadSubtasks({
          environmentId: parent.environmentId,
          input: { threadId: parent.threadId, taskId: task.id, revision: props.revision },
        })
      : null,
  );
  const status = shell?.source.activityRunStatus ?? task.status;
  const label =
    attention === "approval"
      ? gt({ context: "thread status: needs approval" })`Approval`
      : attention === "input"
        ? gt({ context: "thread status: needs user input" })`Input`
        : threadRelationshipStatusLabel(status, m);
  const active = ["pending", "queued", "preparing", "starting", "running"].includes(status);
  const Icon =
    attention === "approval"
      ? ShieldQuestionIcon
      : attention === "input"
        ? MessageCircleQuestionIcon
        : status === "failed"
          ? CircleAlertIcon
          : active
            ? CircleDashedIcon
            : status === "completed"
              ? CheckIcon
              : CirclePauseIcon;
  return (
    <li className={cn(SIDEBAR_TREE_BRANCH, "before:h-1/2 before:w-2")}>
      <button
        type="button"
        aria-current={selected ? "true" : undefined}
        onClick={() => {
          if (remote?.mode === "linked") {
            if (isMobile) setOpenMobile(false);
            remote.open("main");
          } else if (childRef) props.onNavigate(childRef);
          else setDetailOpen(true);
        }}
        className={cn(
          "grid min-h-7 w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 rounded-sm px-1 text-start text-xs focus-visible:outline-2 focus-visible:outline-ring",
          project && "py-1",
          selected
            ? "bg-sidebar-row-active ring-1 ring-inset ring-sidebar-border"
            : "hover:bg-sidebar-row-hover",
        )}
      >
        <span
          dir="auto"
          className={cn("truncate", status === "completed" && !attention && "text-secondary-label")}
        >
          {title}
        </span>
        <span
          className={cn(
            "inline-flex shrink-0 items-center gap-1 text-2xs",
            attention
              ? "text-warning-foreground"
              : status === "failed"
                ? "text-error-foreground"
                : active
                  ? "text-info-foreground"
                  : "text-secondary-label",
          )}
        >
          <Icon aria-hidden className="size-3" />
          {label}
        </span>
        {project ? (
          <span className="col-span-full flex min-w-0 items-center gap-1 text-2xs text-sidebar-muted-foreground">
            <ProjectFavicon project={project} className="size-3 shrink-0" />
            <span dir="auto" className={cn("truncate", branch && "max-w-1/2 shrink-0")}>
              {project.title}
            </span>
            {branch ? (
              <>
                <span aria-hidden>·</span>
                <span dir="auto" className="truncate">
                  {branch}
                </span>
              </>
            ) : null}
          </span>
        ) : null}
      </button>
      {detailOpen ? (
        <Dialog open onOpenChange={setDetailOpen}>
          <DialogPopup>
            <DialogHeader>
              <DialogTitle>{title}</DialogTitle>
            </DialogHeader>
            <DialogPanel>
              {query.error ? (
                <p role="alert">
                  {query.error}{" "}
                  <Button variant="ghost" size="sm" onClick={query.refresh}>
                    <T>Retry</T>
                  </Button>
                </p>
              ) : query.data === null ? (
                <T>Loading…</T>
              ) : (
                <p className="whitespace-pre-wrap break-words text-sm">
                  {query.data[0]?.detail || label}
                </p>
              )}
            </DialogPanel>
          </DialogPopup>
        </Dialog>
      ) : null}
    </li>
  );
}

type SubtaskListProps = {
  tasks: SidebarSubtaskState;
  parentProjectId: ProjectId;
  showProjectContext?: boolean;
  onNavigate: (ref: ScopedThreadRef) => void;
};

export function SidebarSubtasks({ className, ...props }: SubtaskListProps & { className: string }) {
  return (
    <div
      id={props.tasks.id}
      hidden={!props.tasks.expanded}
      className={cn("pe-2.5 pb-1.5 text-xs", className)}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {props.tasks.expanded ? <SubtaskList {...props} /> : null}
    </div>
  );
}

function SubtaskList(props: SubtaskListProps) {
  const { parent, revision, attention } = props.tasks;
  const [showAll, setShowAll] = useState(false);
  const query = useEnvironmentQuery(
    orchestrationEnvironment.threadSubtasks({
      environmentId: parent.environmentId,
      input: { threadId: parent.threadId, revision },
    }),
  );
  const attentionOf = (task: Task) => {
    const ref = target(parent, task);
    return attention.get(task.id) ?? (ref ? attention.get(scopedThreadKey(ref)) : undefined);
  };
  const rank = (task: Task) => (attentionOf(task) ? -1 : priority(task.status));
  const tasks = query.data?.toSorted((a, b) => rank(a) - rank(b));
  return (
    <>
      {query.error ? (
        <p role="alert">
          {query.error}{" "}
          <Button size="sm" variant="ghost" onClick={query.refresh}>
            <T>Retry</T>
          </Button>
        </p>
      ) : tasks === undefined ? (
        <span role="status">
          <T>Loading…</T>
        </span>
      ) : (
        <>
          <ul>
            {(showAll ? tasks : tasks.slice(0, 6)).map((task) => (
              <TaskRow
                key={task.id}
                parent={parent}
                parentProjectId={props.parentProjectId}
                showProjectContext={props.showProjectContext}
                task={task}
                revision={revision}
                attention={attentionOf(task)}
                onNavigate={props.onNavigate}
              />
            ))}
          </ul>
          {tasks.length > 6 && (
            <Button variant="ghost" size="sm" onClick={() => setShowAll(!showAll)}>
              {showAll ? <T>Show less</T> : <T>Show more</T>}
            </Button>
          )}
        </>
      )}
    </>
  );
}
