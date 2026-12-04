import { useAtomValue } from "@effect/atom-react";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { BotId, EnvironmentId } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { BotIcon, ChevronRightIcon, MessageSquareIcon, PlusIcon } from "lucide-react";
import type { ReactNode } from "react";

import { isElectron } from "~/env";
import type { BotsSearch } from "~/routes/_chat.bots";
import { useProjects } from "~/state/entities";
import {
  useConnectedEnvironmentIds,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { Button } from "../ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../ui/empty";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SidebarInset } from "../ui/sidebar";
import { BotAvatar } from "./BotAvatar";
import { BotWorkspace } from "./BotWorkspace";
import { openCreateBotDialog } from "./CreateBotDialog";
import { useOpenBotChat } from "./useOpenBotChat";

export function BotsPage() {
  const gt = useGT();
  const search = useSearch({ from: "/_chat/bots" });
  const navigate = useNavigate();
  const { environments } = useEnvironments();
  const connected = useConnectedEnvironmentIds();
  const primary = usePrimaryEnvironmentId();
  const environmentId =
    search.env === undefined
      ? primary !== null && connected.includes(primary)
        ? primary
        : connected[0]
      : EnvironmentId.make(search.env);
  const select = (next: BotsSearch) => void navigate({ to: "/bots", search: next });
  const environmentLabel =
    environments.find((environment) => environment.environmentId === environmentId)?.label ??
    environmentId;
  const environmentPicker = connected.length > 1 && (
    <div className="w-36 max-w-[30%]">
      <Select
        value={environmentId ?? null}
        onValueChange={(value) => {
          if (value !== null) select({ env: value });
        }}
      >
        <SelectTrigger size="sm" aria-label={gt`Environment`}>
          <SelectValue>{environmentLabel}</SelectValue>
        </SelectTrigger>
        <SelectPopup>
          {environments
            .filter((environment) => connected.includes(environment.environmentId))
            .map((environment) => (
              <SelectItem key={environment.environmentId} value={environment.environmentId}>
                {environment.label}
              </SelectItem>
            ))}
        </SelectPopup>
      </Select>
    </div>
  );

  return (
    <SidebarInset className="h-dvh min-h-0 min-w-0 overflow-hidden">
      {environmentId === undefined ? (
        <>
          <BotsHeader />
          <BotsContent>
            <p className="text-sm text-muted-foreground">
              <T>No environment connected</T>
            </p>
          </BotsContent>
        </>
      ) : (
        <EnvironmentBots
          key={environmentId}
          environmentId={environmentId}
          environmentPicker={environmentPicker}
          search={search}
          select={select}
        />
      )}
    </SidebarInset>
  );
}

function BotsHeader({
  directory,
  botName,
  children,
}: {
  directory?: BotsSearch | undefined;
  botName?: string | undefined;
  children?: ReactNode;
}) {
  const gt = useGT();
  return (
    <WorkspacePageHeader electron={isElectron} reserveNativeControls className="border-b">
      <WorkspaceBreadcrumb ariaLabel={gt`Bots breadcrumb`} className="flex-1">
        <WorkspaceBreadcrumbItem current={directory === undefined}>
          {directory === undefined ? (
            <h1 className="flex min-w-0 items-center gap-2">
              <BotIcon className="size-4 shrink-0" aria-hidden />
              <WorkspaceBreadcrumbText>
                <T>Bots</T>
              </WorkspaceBreadcrumbText>
            </h1>
          ) : (
            <Link
              to="/bots"
              search={directory}
              className="flex items-center gap-2 hover:text-foreground"
            >
              <BotIcon className="size-4 shrink-0" aria-hidden />
              <WorkspaceBreadcrumbText>
                <T>Bots</T>
              </WorkspaceBreadcrumbText>
            </Link>
          )}
        </WorkspaceBreadcrumbItem>
        {botName !== undefined ? (
          <>
            <WorkspaceBreadcrumbSeparator />
            <WorkspaceBreadcrumbItem current>
              <h1 className="min-w-0">
                <WorkspaceBreadcrumbText>{botName}</WorkspaceBreadcrumbText>
              </h1>
            </WorkspaceBreadcrumbItem>
          </>
        ) : null}
      </WorkspaceBreadcrumb>
      {children}
    </WorkspacePageHeader>
  );
}

function BotsContent({ children }: { children: ReactNode }) {
  return (
    <div className="scrollbar-gutter-both min-h-0 min-w-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6">{children}</div>
    </div>
  );
}

function NewBotButton({ disabled, onClick }: { disabled: boolean; onClick: () => void }) {
  return (
    <Button size="sm" disabled={disabled} onClick={onClick}>
      <PlusIcon />
      <T>New bot</T>
    </Button>
  );
}

function EnvironmentBots({
  environmentId,
  environmentPicker,
  search,
  select,
}: {
  environmentId: EnvironmentId;
  environmentPicker: ReactNode;
  search: BotsSearch;
  select: (search: BotsSearch) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const projects = useProjects();
  const live = useEnvironmentQuery(
    serverEnvironment.botsLive({ environmentId, input: {} }),
    messages,
  );
  const botId = search.bot === undefined ? null : BotId.make(search.bot);
  const bots = live.data?.bots ?? [];
  const selected = bots.find((bot) => bot.id === botId);
  const archived = search.archived ?? (selected != null && selected.archivedAt !== null);
  const canCreate = useAtomValue(serverEnvironment.botsUpsert.permissionAtom(environmentId));
  const canChat = useAtomValue(
    serverEnvironment.botsOpenPrimaryThread.permissionAtom(environmentId),
  );
  const openChat = useOpenBotChat();
  const activeCount = bots.filter((bot) => bot.archivedAt === null).length;
  const visibleBots = bots.filter((bot) => (bot.archivedAt !== null) === archived);
  const createBot = () => openCreateBotDialog({ environmentId });
  const directory = { env: environmentId, archived: archived || undefined };

  return (
    <>
      <BotsHeader directory={botId === null ? undefined : directory} botName={selected?.name}>
        {botId === null ? (
          <>
            {environmentPicker}
            {bots.length > 0 ? <NewBotButton disabled={!canCreate} onClick={createBot} /> : null}
          </>
        ) : (
          <>
            {selected && bots.length > 1 ? (
              <div className="w-32 max-w-[27%]">
                <Select
                  value={botId}
                  onValueChange={(value) => {
                    const bot = bots.find((entry) => entry.id === value);
                    if (bot)
                      select({
                        env: environmentId,
                        bot: bot.id,
                        archived: bot.archivedAt !== null,
                      });
                  }}
                >
                  <SelectTrigger size="sm" aria-label={gt`Switch bot`}>
                    <SelectValue>{selected.name}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {bots.map((bot) => (
                      <SelectItem key={bot.id} value={bot.id}>
                        {bot.name}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
            ) : null}
            {environmentPicker}
          </>
        )}
      </BotsHeader>
      <BotsContent key={botId ?? "directory"}>
        {botId !== null ? (
          <BotWorkspace
            environmentId={environmentId}
            botId={botId}
            initialTab={search.tab}
            onTabChange={(tab) => select({ ...search, env: environmentId, bot: botId, tab })}
            onClose={() => select(directory)}
          />
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1">
                <Button
                  size="sm"
                  variant={archived ? "ghost" : "secondary"}
                  aria-pressed={!archived}
                  onClick={() => select({ env: environmentId })}
                >
                  <T context="bot status filter">Active</T>
                  <span className="text-muted-foreground tabular-nums">{activeCount}</span>
                </Button>
                <Button
                  size="sm"
                  variant={archived ? "secondary" : "ghost"}
                  aria-pressed={archived}
                  onClick={() => select({ env: environmentId, archived: true })}
                >
                  <T context="bot status filter">Archived</T>
                  <span className="text-muted-foreground tabular-nums">
                    {bots.length - activeCount}
                  </span>
                </Button>
              </div>
            </div>
            {live.error ? (
              <p role="alert" className="text-sm text-destructive-foreground">
                {live.error}
              </p>
            ) : null}
            {live.data === null && live.error === null ? (
              <p role="status" className="text-sm text-muted-foreground">
                <T>Loading bots…</T>
              </p>
            ) : live.data !== null && bots.length === 0 ? (
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <BotIcon />
                  </EmptyMedia>
                  <EmptyTitle>
                    <T>No bots yet</T>
                  </EmptyTitle>
                  <EmptyDescription>
                    <T>Create a bot with its own instructions and memory.</T>
                  </EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <NewBotButton disabled={!canCreate} onClick={createBot} />
                </EmptyContent>
              </Empty>
            ) : live.data !== null && visibleBots.length === 0 ? (
              <p className="py-3 text-sm text-muted-foreground">
                {archived ? <T>No archived bots</T> : <T>No active bots</T>}
              </p>
            ) : null}
            {visibleBots.length > 0 ? (
              <ul className="space-y-2">
                {visibleBots.map((bot) => {
                  const project = projects.find(
                    (entry) =>
                      entry.environmentId === environmentId && entry.id === bot.defaultProjectId,
                  );
                  return (
                    <li
                      key={bot.id}
                      className="relative flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/75 bg-card/60 p-4 hover:bg-accent/40"
                    >
                      <Link
                        to="/bots"
                        search={{ env: environmentId, bot: bot.id, archived }}
                        aria-label={gt`Configure ${{ name: bot.name }}`}
                        className="flex min-w-0 flex-[1_1_12rem] items-center gap-3 outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
                      >
                        <BotAvatar size="md" icon={bot.icon} />
                        <div className="min-w-0">
                          <h2 className="text-sm font-medium wrap-anywhere">{bot.name}</h2>
                          <p className="text-xs text-muted-foreground wrap-anywhere">
                            {project?.title ??
                              (bot.defaultProjectId === null
                                ? gt`No linked project`
                                : gt`Unavailable project`)}
                            {" · "}
                            {bot.modelSelection?.model ?? gt`Inherit project default`}
                            {" · "}
                            {archived ? (
                              <T context="bot status">Archived</T>
                            ) : (
                              <T context="bot status">Active</T>
                            )}
                          </p>
                        </div>
                      </Link>
                      <div className="ml-auto flex items-center gap-2">
                        {!archived && canChat ? (
                          <div className="relative z-10">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => void openChat(environmentId, bot.id)}
                            >
                              <MessageSquareIcon />
                              <T>Open chat</T>
                            </Button>
                          </div>
                        ) : null}
                        <ChevronRightIcon
                          className="size-4 text-muted-foreground rtl:rotate-180"
                          aria-hidden
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </div>
        )}
      </BotsContent>
    </>
  );
}
