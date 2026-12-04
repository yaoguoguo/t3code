import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import { botThreadDisplayTitle, botThreadStatusLabels } from "@t3tools/client-runtime/bots";
import {
  AuthOrchestrationOperateScope,
  type BotSummary,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { PlusIcon, RefreshCwIcon } from "lucide-react";
import { useState } from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { formatRelativeTimeLabel } from "~/timestampFormat";

export function BotChatsTab({
  environmentId,
  bot,
  creating,
  onNewChat,
  onChatOpened,
}: {
  environmentId: EnvironmentId;
  bot: BotSummary;
  creating: boolean;
  onNewChat: () => void;
  onChatOpened: (() => void) | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const now = useNowMinute();
  const query = useEnvironmentQuery(
    serverEnvironment.botThreads({ environmentId, input: { botId: bot.id } }),
    messages,
  );
  const canCreate = useAtomValue(serverEnvironment.botsCreateThread.permissionAtom(environmentId));
  const canUnarchive = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const unarchive = useAtomCommand(threadEnvironment.unarchive, { label: "unarchive Bot chat" });
  const [unarchiving, setUnarchiving] = useState<ThreadId | null>(null);
  const [filter, setFilter] = useState<"all" | "active" | "archived">("all");
  const [search, setSearch] = useState("");
  const threads = query.data?.threads ?? [];
  const searchTerm = search.trim().toLocaleLowerCase();
  const activeCount = threads.filter((thread) => thread.archivedAt === null).length;
  const filters = [
    { value: "all", label: gt`All`, count: threads.length },
    { value: "active", label: gt({ context: "bot status filter" })`Active`, count: activeCount },
    {
      value: "archived",
      label: gt({ context: "bot status filter" })`Archived`,
      count: threads.length - activeCount,
    },
  ] as const;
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
    <section aria-label={gt`All chats`} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          {filters.map(({ value, label, count }) => (
            <Button
              key={value}
              size="sm"
              variant={filter === value ? "secondary" : "ghost"}
              aria-pressed={filter === value}
              onClick={() => setFilter(value)}
            >
              {label}
              <span className="text-muted-foreground tabular-nums">{count}</span>
            </Button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" disabled={query.isPending} onClick={query.refresh}>
            <RefreshCwIcon />
            <T>Refresh</T>
          </Button>
          {canCreate && bot.archivedAt === null ? (
            <Button size="sm" disabled={creating} onClick={onNewChat}>
              <PlusIcon />
              <T>New chat</T>
            </Button>
          ) : null}
        </div>
      </div>
      <Input
        size="sm"
        type="search"
        aria-label={gt`Search chats`}
        placeholder={gt`Search chats`}
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      {query.error ? (
        <p role="alert" className="text-sm text-destructive-foreground">
          {query.error}
        </p>
      ) : null}
      {query.data === null && !query.error ? (
        <p role="status" className="text-sm text-muted-foreground">
          <T>Loading chats…</T>
        </p>
      ) : null}
      {query.data !== null && visible.length === 0 ? (
        <p className="py-3 text-sm text-muted-foreground">
          {threads.length === 0 ? <T>No chats yet</T> : <T>No matching chats</T>}
        </p>
      ) : null}
      {visible.length > 0 ? (
        <ul className="divide-y rounded-xl border">
          {visible.map((thread) => {
            const title =
              botThreadDisplayTitle(thread, bot.name) ??
              (thread.isPrimary ? gt`Primary chat` : gt`Untitled chat`);
            return (
              <li
                key={thread.id}
                className="flex min-w-0 flex-wrap items-center justify-between gap-3 px-3 py-3"
              >
                <div className="min-w-0 flex-[1_1_13rem] space-y-1">
                  <Link
                    to="/$environmentId/$threadId"
                    params={{ environmentId, threadId: thread.id }}
                    onClick={onChatOpened}
                    className="rounded-sm text-sm font-medium wrap-anywhere hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    {title}
                  </Link>
                  {thread.latestMessageExcerpt && thread.latestMessageExcerpt !== title ? (
                    <p className="truncate text-xs text-muted-foreground">
                      {thread.latestMessageExcerpt}
                    </p>
                  ) : null}
                  <div className="flex flex-wrap items-center gap-1">
                    <Badge variant="secondary" size="sm">
                      {messages(botThreadStatusLabels[thread.status])}
                    </Badge>
                    {thread.isPrimary ? (
                      <Badge variant="info" size="sm">
                        <T>Primary</T>
                      </Badge>
                    ) : null}
                    {thread.readOnly ? (
                      <Badge variant="outline" size="sm">
                        <T>Read-only</T>
                      </Badge>
                    ) : null}
                    {thread.settled ? (
                      <Badge variant="outline" size="sm">
                        <T>Settled</T>
                      </Badge>
                    ) : null}
                    {thread.archivedAt !== null ? (
                      <Badge variant="outline" size="sm">
                        <T context="bot status">Archived</T>
                      </Badge>
                    ) : null}
                  </div>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <time dateTime={thread.updatedAt} className="text-xs text-muted-foreground">
                    {formatRelativeTimeLabel(
                      thread.updatedAt,
                      Date.parse(`${now}:00.000Z`),
                      messages,
                    )}
                  </time>
                  {thread.archivedAt !== null && canUnarchive ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={unarchiving !== null}
                      onClick={() => void restore(thread.id)}
                    >
                      <T>Unarchive</T>
                    </Button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
