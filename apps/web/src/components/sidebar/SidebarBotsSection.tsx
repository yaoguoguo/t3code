import { useAtomValue } from "@effect/atom-react";
import { createLink, Link } from "@tanstack/react-router";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type {
  ContextMenuSource,
  EnvironmentId,
  ScopedProjectRef,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { ChevronDownIcon, EllipsisIcon, HistoryIcon, PlusIcon, Settings2Icon } from "lucide-react";
import { type ComponentProps, useId, useState } from "react";

import { contextMenuSourceOf } from "~/contextMenuSource";
import { useNowMinute } from "~/hooks/useNowMinute";
import { cn } from "~/lib/utils";
import { useConnectedEnvironmentIds, useEnvironments } from "~/state/environments";
import { serverEnvironment } from "~/state/server";
import { formatRelativeTime } from "~/timestampFormat";
import { BotAvatar } from "../bots/BotAvatar";
import { openCreateBotDialog, useBotCreateTargets } from "../bots/CreateBotDialog";
import { useOpenBotChat } from "../bots/useOpenBotChat";
import { splitBotSidebarChats, type groupSidebarBots } from "../Sidebar.logic";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useSidebarMobile } from "../ui/sidebar";
import {
  SIDEBAR_TREE_BRANCH,
  SidebarSubtasks,
  SidebarSubtaskSummary,
  SidebarSubtaskToggle,
  useSidebarSubtasks,
} from "./SidebarSubtasks";
import { ThreadRenameInput } from "./SidebarThreadRow";

type BotGroup = ReturnType<typeof groupSidebarBots>[number];
type RevealActiveRow = (node: HTMLElement | null, key: string) => void | (() => void);

const CONVERSATION_BRANCH_CLASS_NAME = cn(SIDEBAR_TREE_BRANCH, "before:h-4.5 before:w-2.5");
const CONVERSATION_ROW_CLASS_NAME = "flex h-9 min-w-0 items-center gap-2.5 px-2.5 text-sm";
const REVEAL_ROW_CLASS_NAME = cn(
  CONVERSATION_ROW_CLASS_NAME,
  "w-full cursor-pointer rounded-md text-left text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground disabled:cursor-default disabled:opacity-64",
);

type ConversationActions = {
  onActivate: (threadRef: ScopedThreadRef) => void;
  renamingKey: string | null;
  renamingTitle: string;
  onTitleChange: (title: string) => void;
  onCommitRename: (threadRef: ScopedThreadRef, title: string) => void;
  onCancelRename: () => void;
  onContextMenu: (
    threadRef: ScopedThreadRef,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => void;
};

const BotConversationLink = createLink(function BotConversationAnchor({
  selected,
  ...props
}: ComponentProps<"a"> & { selected: boolean }) {
  return <a {...props} aria-current={selected ? "true" : undefined} />;
});

function botThreadKey(thread: EnvironmentThreadShell) {
  return scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
}

function botConversationNeedsAttention(thread: EnvironmentThreadShell) {
  return (
    thread.hasPendingApprovals || thread.hasPendingUserInput || thread.hasActionableProposedPlan
  );
}

function BotConversationTime({ timestamp }: { timestamp: string }) {
  const now = useNowMinute();
  const messages = useMessages();
  const gt = useGT();
  const relative = formatRelativeTime(timestamp, Date.parse(`${now}:00.000Z`), messages);
  return relative === null ? null : (
    <time
      dateTime={timestamp}
      aria-hidden
      className="text-xs tabular-nums text-secondary-label group-focus-within/bot-chat:opacity-0 group-hover/bot-chat:opacity-0 pointer-coarse:opacity-0"
    >
      {relative.suffix === null ? gt({ context: "relative time" })`now` : relative.value}
    </time>
  );
}

function useBotGroupCollapse(activeRowKey: string | null) {
  const [state, setState] = useState({ activeRowKey, collapsed: false });
  if (state.activeRowKey !== activeRowKey) {
    setState({ activeRowKey, collapsed: activeRowKey === null && state.collapsed });
  }
  return [state.collapsed, () => setState({ activeRowKey, collapsed: !state.collapsed })] as const;
}

export function SidebarBotsSection({
  activeEnvironmentId,
  activeRowKey,
  groups,
  scopedProjectRef,
  revealActiveRow,
  conversationActions,
  hasBots,
  hidden,
}: {
  activeEnvironmentId: EnvironmentId | null;
  activeRowKey: string | null;
  groups: readonly BotGroup[];
  scopedProjectRef: ScopedProjectRef | null;
  revealActiveRow: RevealActiveRow;
  conversationActions: ConversationActions;
  hasBots: boolean;
  hidden: boolean;
}) {
  const gt = useGT();
  const listId = useId();
  const connected = useConnectedEnvironmentIds();
  const { environments } = useEnvironments();
  const createTargets = useBotCreateTargets();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const activeBotKey =
    activeRowKey === null
      ? null
      : (groups.find(({ threads }) =>
          threads.some((thread) => botThreadKey(thread) === activeRowKey),
        )?.key ?? null);
  const [collapsed, toggleCollapsed] = useBotGroupCollapse(
    activeBotKey === null ? null : activeRowKey,
  );
  const canCreateBot =
    scopedProjectRef === null
      ? createTargets.length > 0
      : createTargets.includes(scopedProjectRef.environmentId);
  if (hidden || (!hasBots && !canCreateBot)) return null;
  const expanded = !collapsed && groups.length > 0;
  return (
    <section aria-label={gt`Bots`}>
      <div className="mx-0.5 flex items-center gap-0.5">
        <div className="min-w-0 flex-1">
          {groups.length > 0 ? (
            <CollapsibleSectionHeader
              expanded={expanded}
              tone="muted"
              aria-controls={listId}
              accessory={
                !expanded ? (
                  <span className="font-normal tabular-nums">{groups.length}</span>
                ) : undefined
              }
              onClick={toggleCollapsed}
            >
              <T>Bots</T>
            </CollapsibleSectionHeader>
          ) : (
            <div className="flex h-8 items-center px-2 text-xs font-medium text-sidebar-muted-foreground">
              <T>Bots</T>
            </div>
          )}
        </div>
        <SharedTooltipTrigger
          label={gt`Manage bots`}
          render={
            <Button
              variant="ghost-muted"
              size="icon-xs"
              aria-label={gt`Manage bots`}
              render={
                <Link
                  to="/bots"
                  onClick={() => {
                    if (isMobile) setOpenMobile(false);
                  }}
                />
              }
            />
          }
        >
          <Settings2Icon />
        </SharedTooltipTrigger>
        {canCreateBot ? (
          <SharedTooltipTrigger
            label={gt`New bot`}
            render={
              <Button
                variant="ghost-muted"
                size="icon-xs"
                aria-label={gt`New bot`}
                aria-haspopup="dialog"
                onClick={() => {
                  if (isMobile) setOpenMobile(false);
                  openCreateBotDialog({
                    environmentId:
                      scopedProjectRef?.environmentId ?? activeEnvironmentId ?? undefined,
                    defaultProjectId: scopedProjectRef?.projectId,
                  });
                }}
              />
            }
          >
            <PlusIcon />
          </SharedTooltipTrigger>
        ) : null}
      </div>
      <ul id={listId} hidden={!expanded} className="space-y-2">
        {groups.map((group) => (
          <SidebarBotRow
            key={group.key}
            group={group}
            activeRowKey={activeBotKey === group.key ? activeRowKey : null}
            scopedProjectRef={scopedProjectRef}
            revealActiveRow={revealActiveRow}
            conversationActions={conversationActions}
            environmentLabel={
              connected.length > 1
                ? environments.find((entry) => entry.environmentId === group.environmentId)?.label
                : undefined
            }
          />
        ))}
      </ul>
    </section>
  );
}

function SidebarBotRow({
  group,
  activeRowKey,
  environmentLabel,
  scopedProjectRef,
  revealActiveRow,
  conversationActions,
}: {
  group: BotGroup;
  activeRowKey: string | null;
  environmentLabel: string | undefined;
  scopedProjectRef: ScopedProjectRef | null;
  revealActiveRow: RevealActiveRow;
  conversationActions: ConversationActions;
}) {
  const { environmentId, bot, threads, hasChats } = group;
  const gt = useGT();
  const listId = useId();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const openChat = useOpenBotChat();
  const newChat = useOpenBotChat("new");
  const canStartChat = useAtomValue(
    (hasChats
      ? serverEnvironment.botsCreateThread
      : serverEnvironment.botsOpenPrimaryThread
    ).permissionAtom(environmentId),
  );
  const [collapsed, toggleCollapsed] = useBotGroupCollapse(activeRowKey);
  const [busy, setBusy] = useState(false);
  const [showOlder, setShowOlder] = useState(false);
  const olderListId = useId();
  const now = useNowMinute();
  const start = async () => {
    if (busy) return;
    setBusy(true);
    const opened = hasChats
      ? await newChat(
          environmentId,
          bot.id,
          scopedProjectRef?.environmentId === environmentId
            ? scopedProjectRef.projectId
            : undefined,
        )
      : await openChat(environmentId, bot.id);
    setBusy(false);
    if (opened && isMobile) setOpenMobile(false);
  };
  const configureLabel = gt`Configure ${{ name: bot.name }}`;
  const newChatLabel = gt`New chat for ${{ name: bot.name }}`;
  const sortedThreads = threads.toSorted(
    (left, right) =>
      Number(right.id === bot.primaryThreadId) - Number(left.id === bot.primaryThreadId) ||
      right.updatedAt.localeCompare(left.updatedAt),
  );
  const { recent, older } = splitBotSidebarChats(
    sortedThreads,
    bot.primaryThreadId,
    activeRowKey,
    Date.parse(`${now}:00.000Z`),
  );
  const rows = older.length === 0 ? recent : [...recent, null, ...(showOlder ? older : [])];
  const hiddenStatus = !collapsed
    ? null
    : threads.some(botConversationNeedsAttention)
      ? "attention"
      : threads.some((thread) => threadRuntimeIsActive(thread.runtime))
        ? "working"
        : null;

  const hasCount = collapsed;
  const actionSlotClassName = canStartChat
    ? "group-hover/bot-row:min-w-18 group-focus-within/bot-row:min-w-18 pointer-coarse:min-w-18"
    : "group-hover/bot-row:min-w-12 group-focus-within/bot-row:min-w-12 pointer-coarse:min-w-12";

  return (
    <li>
      <div className="group/bot-row relative rounded-(--control-radius) hover:bg-sidebar-row-hover">
        <button
          type="button"
          aria-controls={listId}
          aria-expanded={!collapsed}
          aria-description={
            hiddenStatus === "attention"
              ? gt`Needs attention`
              : hiddenStatus === "working"
                ? gt`Working`
                : undefined
          }
          onClick={toggleCollapsed}
          className="flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-(--control-radius) px-(--sidebar-row-content-inset) text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <BotAvatar icon={bot.icon} size="xs" />
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-sidebar-foreground/90">
            {bot.name}
          </span>
          {bot.archivedAt === null && bot.enabled === false ? (
            <Badge variant="secondary">
              <T>Paused</T>
            </Badge>
          ) : null}
          {environmentLabel ? (
            <span className="min-w-0 max-w-16 truncate text-2xs text-sidebar-muted-foreground">
              {environmentLabel}
            </span>
          ) : null}
          {hiddenStatus ? (
            <span
              aria-hidden
              className={cn(
                "size-1.5 shrink-0 rounded-full",
                hiddenStatus === "attention" ? "bg-warning" : "bg-info",
              )}
            />
          ) : null}
          <span
            className={cn(
              "flex min-w-0 shrink-0 justify-end",
              actionSlotClassName,
              !hasCount &&
                "-ms-2.5 group-hover/bot-row:ms-0 group-focus-within/bot-row:ms-0 pointer-coarse:ms-0",
            )}
          >
            {hasCount ? (
              <span className="text-xs tabular-nums text-sidebar-muted-foreground group-focus-within/bot-row:invisible group-hover/bot-row:invisible pointer-coarse:invisible">
                {threads.length}
              </span>
            ) : null}
          </span>
          <ChevronDownIcon
            aria-hidden
            className={cn(
              "size-3 shrink-0 text-sidebar-muted-foreground transition-transform",
              collapsed && "-rotate-90",
            )}
          />
        </button>
        <div className="absolute inset-y-0 end-6 flex items-center opacity-0 group-focus-within/bot-row:opacity-100 group-hover/bot-row:opacity-100 pointer-coarse:opacity-100">
          <SharedTooltipTrigger
            label={gt`View all chats`}
            render={
              <Button
                variant="ghost-muted"
                size="icon-xs"
                aria-label={gt`View all chats`}
                render={
                  <Link
                    to="/bots"
                    search={{ env: environmentId, bot: bot.id, tab: "chats" }}
                    onClick={() => {
                      if (isMobile) setOpenMobile(false);
                    }}
                  />
                }
              />
            }
          >
            <HistoryIcon />
          </SharedTooltipTrigger>
          <SharedTooltipTrigger
            label={configureLabel}
            render={
              <Button
                variant="ghost-muted"
                size="icon-xs"
                aria-label={configureLabel}
                render={
                  <Link
                    to="/bots"
                    search={{ env: environmentId, bot: bot.id }}
                    onClick={() => {
                      if (isMobile) setOpenMobile(false);
                    }}
                  />
                }
              />
            }
          >
            <Settings2Icon />
          </SharedTooltipTrigger>
          {canStartChat ? (
            <SharedTooltipTrigger
              label={newChatLabel}
              render={
                <Button
                  variant="ghost-muted"
                  size="icon-xs"
                  aria-label={newChatLabel}
                  disabled={busy}
                  onClick={() => void start()}
                />
              }
            >
              <PlusIcon />
            </SharedTooltipTrigger>
          ) : null}
        </div>
      </div>
      <ul id={listId} hidden={collapsed} className="ps-4.25">
        {!collapsed &&
          rows.map((thread) => {
            if (thread === null) {
              return (
                <li key={olderListId} className={CONVERSATION_BRANCH_CLASS_NAME}>
                  <button
                    type="button"
                    className={REVEAL_ROW_CLASS_NAME}
                    aria-expanded={showOlder}
                    onClick={() => setShowOlder(!showOlder)}
                  >
                    {showOlder ? gt`Hide older` : gt`Show ${{ count: older.length }} older`}
                  </button>
                </li>
              );
            }
            const key = botThreadKey(thread);
            return (
              <SidebarBotConversationRow
                key={key}
                bot={bot}
                thread={thread}
                selected={activeRowKey === key}
                revealActiveRow={revealActiveRow}
                actions={conversationActions}
              />
            );
          })}
        {!collapsed && !hasChats && canStartChat ? (
          <li className={CONVERSATION_BRANCH_CLASS_NAME}>
            <button
              type="button"
              className={REVEAL_ROW_CLASS_NAME}
              disabled={busy}
              onClick={() => void start()}
            >
              <T>Start chat</T>
            </button>
          </li>
        ) : null}
      </ul>
    </li>
  );
}

function SidebarBotConversationRow({
  bot,
  thread,
  selected,
  revealActiveRow,
  actions,
}: {
  bot: BotGroup["bot"];
  thread: EnvironmentThreadShell;
  selected: boolean;
  revealActiveRow: RevealActiveRow;
  actions: ConversationActions;
}) {
  const gt = useGT();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const threadRef = scopeThreadRef(thread.environmentId, thread.id);
  const key = scopedThreadKey(threadRef);
  const renaming = actions.renamingKey === key;
  const tasks = useSidebarSubtasks(
    threadRef,
    renaming ? undefined : thread.source?.subtaskSummary,
    {
      defaultExpanded: true,
    },
  );
  const { title, source } = thread;
  const firstLine = source.latestVisibleMessage?.text
    .trim()
    .split(/\r\n?|\n/, 1)[0]
    ?.trim();
  const displayTitle =
    source.titleRenamed === true ||
    (title && title !== "New thread" && (title !== bot.name || source.titleRenamed === false))
      ? title
      : firstLine || (thread.id === bot.primaryThreadId ? gt`Primary chat` : gt`New chat`);
  const timestamp = thread.latestUserMessageAt ?? thread.updatedAt;

  return (
    <li className={CONVERSATION_BRANCH_CLASS_NAME}>
      <div
        className={cn(
          "rounded-md text-sidebar-foreground",
          selected
            ? "bg-sidebar-row-active light:ring-1 light:ring-inset light:ring-sidebar-border/70"
            : "hover:bg-sidebar-row-hover",
        )}
      >
        {renaming ? (
          <div className={CONVERSATION_ROW_CLASS_NAME}>
            <ThreadRenameInput
              title={actions.renamingTitle}
              onTitleChange={actions.onTitleChange}
              onCommit={() => actions.onCommitRename(threadRef, actions.renamingTitle)}
              onCancel={actions.onCancelRename}
            />
          </div>
        ) : (
          <div
            className="group/bot-chat relative flex items-center"
            onContextMenu={(event) => {
              event.preventDefault();
              event.stopPropagation();
              actions.onContextMenu(
                threadRef,
                { x: event.clientX, y: event.clientY },
                contextMenuSourceOf(event),
              );
            }}
          >
            {tasks ? <SidebarSubtaskToggle tasks={tasks} className="ms-2.5" /> : null}
            <BotConversationLink
              ref={selected ? (node) => revealActiveRow(node, key) : undefined}
              to="/$environmentId/$threadId"
              params={{ environmentId: thread.environmentId, threadId: thread.id }}
              selected={selected}
              onClick={() => {
                if (isMobile) setOpenMobile(false);
              }}
              className={cn(
                CONVERSATION_ROW_CLASS_NAME,
                "flex-1 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              )}
            >
              <span className="min-w-0 flex-1 truncate">{displayTitle}</span>
              {botConversationNeedsAttention(thread) ? (
                <span
                  role="img"
                  className="size-1.5 shrink-0 rounded-full bg-warning"
                  aria-label={gt`Needs attention`}
                />
              ) : threadRuntimeIsActive(thread.runtime) ? (
                <span
                  role="img"
                  className="size-1.5 shrink-0 rounded-full bg-info"
                  aria-label={gt`Working`}
                />
              ) : null}
              <span className="inline-flex min-w-8 shrink-0 justify-end">
                {timestamp ? <BotConversationTime timestamp={timestamp} /> : null}
              </span>
            </BotConversationLink>
            <div className="absolute inset-y-0 end-2.5 flex items-center opacity-0 group-focus-within/bot-chat:opacity-100 group-hover/bot-chat:opacity-100 pointer-coarse:opacity-100">
              <Button
                variant="ghost-muted"
                size="icon-xs"
                aria-haspopup="menu"
                aria-label={gt`Conversation actions for ${{ title: displayTitle }}`}
                onClick={(event) => {
                  const rect = event.currentTarget.getBoundingClientRect();
                  actions.onContextMenu(
                    threadRef,
                    { x: rect.left, y: rect.bottom + 4 },
                    contextMenuSourceOf(event),
                  );
                }}
              >
                <EllipsisIcon />
              </Button>
            </div>
          </div>
        )}
        {tasks ? (
          <>
            {!tasks.expanded ? (
              <div className="-mt-1 flex min-h-4 items-center gap-1.5 ps-10 pe-2.5 pb-1.5 text-xs text-secondary-label">
                <SidebarSubtaskSummary tasks={tasks} />
              </div>
            ) : null}
            <SidebarSubtasks
              tasks={tasks}
              parentProjectId={thread.projectId}
              showProjectContext
              onNavigate={actions.onActivate}
              className="ps-11.5"
            />
          </>
        ) : null}
      </div>
    </li>
  );
}
