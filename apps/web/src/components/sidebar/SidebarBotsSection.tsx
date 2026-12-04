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
import {
  ChevronDownIcon,
  ChevronRightIcon,
  EllipsisIcon,
  HistoryIcon,
  MessageSquareIcon,
  PlusIcon,
  Settings2Icon,
} from "lucide-react";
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
import { Button } from "../ui/button";
import { Badge } from "../ui/badge";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useSidebarMobile } from "../ui/sidebar";
import { ThreadRenameInput } from "./SidebarThreadRow";

type BotGroup = ReturnType<typeof groupSidebarBots>[number];
type RevealActiveRow = (node: HTMLElement | null, key: string) => void | (() => void);
type ConversationActions = {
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

function BotConversationTime({ timestamp }: { timestamp: string }) {
  const now = useNowMinute();
  const messages = useMessages();
  const gt = useGT();
  const relative = formatRelativeTime(timestamp, Date.parse(`${now}:00.000Z`), messages);
  return relative === null ? null : (
    <time
      dateTime={timestamp}
      aria-hidden
      className="shrink-0 text-2xs font-normal text-sidebar-muted-foreground tabular-nums"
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
    <section
      aria-label={gt`Bots`}
      className="mt-1 mb-2.5 rounded-xl border border-sidebar-border/80 bg-card/60 p-1.5 shadow-xs/5"
    >
      <div className="flex items-center gap-0.5">
        <div className="min-w-0 flex-1">
          {groups.length > 0 ? (
            <CollapsibleSectionHeader
              expanded={expanded}
              tone="emphasized"
              aria-controls={listId}
              accessory={
                !expanded ? (
                  <span className="text-2xs tabular-nums">{groups.length}</span>
                ) : undefined
              }
              onClick={toggleCollapsed}
            >
              <T>Bots</T>
            </CollapsibleSectionHeader>
          ) : (
            <div className="flex h-8 items-center px-2 text-xs font-medium text-sidebar-foreground/80">
              <T>Bots</T>
            </div>
          )}
        </div>
        <SharedTooltipTrigger
          label={gt`Manage bots`}
          render={
            <Button
              variant="ghost"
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
                variant="ghost"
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
      <ul id={listId} hidden={!expanded} className="mt-0.5 space-y-0.5">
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

  return (
    <li className="space-y-0.5">
      <div className="group/bot-row flex min-w-0 items-center gap-0.5 rounded-lg pr-1 hover:bg-sidebar-row-hover">
        <button
          type="button"
          aria-controls={listId}
          aria-expanded={!collapsed}
          onClick={toggleCollapsed}
          className="flex min-h-8 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-left text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {collapsed ? (
            <ChevronRightIcon
              className="size-3 shrink-0 text-sidebar-muted-foreground"
              aria-hidden
            />
          ) : (
            <ChevronDownIcon
              className="size-3 shrink-0 text-sidebar-muted-foreground"
              aria-hidden
            />
          )}
          <BotAvatar icon={bot.icon} />
          <span className="min-w-0 flex-1 truncate">{bot.name}</span>
          {bot.archivedAt === null && bot.enabled === false ? (
            <Badge variant="secondary">
              <T>Paused</T>
            </Badge>
          ) : null}
          {collapsed ? (
            <span className="shrink-0 rounded-full bg-sidebar-border/60 px-1.5 text-2xs tabular-nums">
              {threads.length}
            </span>
          ) : null}
          {environmentLabel ? (
            <span className="max-w-16 truncate text-2xs font-normal text-sidebar-muted-foreground">
              {environmentLabel}
            </span>
          ) : null}
        </button>
        <div className="flex shrink-0 items-center gap-0.5 pointer-fine:opacity-0 group-focus-within/bot-row:opacity-100 group-hover/bot-row:opacity-100">
          <SharedTooltipTrigger
            label={gt`View all chats`}
            render={
              <Button
                variant="ghost"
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
                variant="ghost"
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
                  variant="ghost"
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
      <ul
        id={listId}
        hidden={collapsed}
        className="ml-4 space-y-px border-l border-sidebar-border/70 pl-2"
      >
        {!collapsed &&
          rows.map((thread) => {
            if (thread === null) {
              return (
                <li key={olderListId}>
                  <Button
                    variant="ghost"
                    size="xs"
                    aria-expanded={showOlder}
                    onClick={() => setShowOlder(!showOlder)}
                  >
                    {showOlder ? gt`Hide older` : gt`Show ${{ count: older.length }} older`}
                  </Button>
                </li>
              );
            }
            const threadRef = scopeThreadRef(environmentId, thread.id);
            const key = scopedThreadKey(threadRef);
            const selected = activeRowKey === key;
            const renaming = conversationActions.renamingKey === key;
            const title = thread.title;
            const titleRenamed = thread.source.titleRenamed;
            const firstLine = thread.source.latestVisibleMessage?.text
              .trim()
              .split(/\r\n?|\n/, 1)[0]
              ?.trim();
            const displayTitle =
              titleRenamed === true ||
              (title && title !== "New thread" && (title !== bot.name || titleRenamed === false))
                ? title
                : firstLine ||
                  (thread.id === bot.primaryThreadId ? gt`Primary chat` : gt`New chat`);
            const timestamp = thread.latestUserMessageAt ?? thread.updatedAt;
            const needsAttention =
              thread.hasPendingApprovals ||
              thread.hasPendingUserInput ||
              thread.hasActionableProposedPlan;
            return (
              <li
                key={key}
                className={cn(
                  "group/bot-chat flex min-h-8 min-w-0 items-center gap-0.5 rounded-md pr-1 text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
                  selected && "bg-sidebar-row-selected font-medium text-sidebar-foreground",
                )}
                onContextMenu={(event) => {
                  if (renaming) return;
                  event.preventDefault();
                  event.stopPropagation();
                  conversationActions.onContextMenu(
                    threadRef,
                    { x: event.clientX, y: event.clientY },
                    contextMenuSourceOf(event),
                  );
                }}
              >
                {renaming ? (
                  <div className="flex min-w-0 flex-1 items-center px-2">
                    <ThreadRenameInput
                      title={conversationActions.renamingTitle}
                      onTitleChange={conversationActions.onTitleChange}
                      onCommit={() =>
                        conversationActions.onCommitRename(
                          threadRef,
                          conversationActions.renamingTitle,
                        )
                      }
                      onCancel={conversationActions.onCancelRename}
                    />
                  </div>
                ) : (
                  <>
                    <BotConversationLink
                      ref={selected ? (node) => revealActiveRow(node, key) : undefined}
                      to="/$environmentId/$threadId"
                      params={{ environmentId, threadId: thread.id }}
                      selected={selected}
                      onClick={() => {
                        if (isMobile) setOpenMobile(false);
                      }}
                      className="flex min-h-8 min-w-0 flex-1 items-center gap-1.5 rounded-md px-2 text-xs"
                    >
                      <MessageSquareIcon className="size-3 shrink-0 opacity-70" aria-hidden />
                      <span className="min-w-0 flex-1 truncate">{displayTitle}</span>
                      {needsAttention ? (
                        <span
                          role="img"
                          className="size-1.5 shrink-0 rounded-full bg-warning"
                          aria-label={gt`Needs attention`}
                        />
                      ) : threadRuntimeIsActive(thread.runtime) ? (
                        <span
                          role="img"
                          className="size-1.5 shrink-0 rounded-full bg-primary"
                          aria-label={gt`Working`}
                        />
                      ) : null}
                      {timestamp ? <BotConversationTime timestamp={timestamp} /> : null}
                    </BotConversationLink>
                    <div className="shrink-0 pointer-fine:opacity-0 group-focus-within/bot-chat:opacity-100 group-hover/bot-chat:opacity-100">
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-haspopup="menu"
                        aria-label={gt`Conversation actions for ${{ title: displayTitle }}`}
                        onClick={(event) => {
                          const rect = event.currentTarget.getBoundingClientRect();
                          conversationActions.onContextMenu(
                            threadRef,
                            { x: rect.left, y: rect.bottom + 4 },
                            contextMenuSourceOf(event),
                          );
                        }}
                      >
                        <EllipsisIcon />
                      </Button>
                    </div>
                  </>
                )}
              </li>
            );
          })}
        {!collapsed && !hasChats && canStartChat ? (
          <li>
            <Button variant="ghost" size="xs" disabled={busy} onClick={() => void start()}>
              <PlusIcon />
              <T>Start chat</T>
            </Button>
          </li>
        ) : null}
      </ul>
    </li>
  );
}
