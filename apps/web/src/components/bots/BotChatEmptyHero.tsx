import type { BotId, EnvironmentId } from "@t3tools/contracts";
import { T } from "gt-react";
import { useProjects } from "~/state/entities";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../ui/empty";
import { useBotDetail } from "./BotWorkspace";
import { BotAvatar } from "./BotAvatar";

export function BotChatEmptyHero({
  environmentId,
  botId,
  readOnly,
  onInspect,
}: {
  environmentId: EnvironmentId;
  botId: BotId;
  readOnly: boolean;
  onInspect: () => void;
}) {
  const bot = useBotDetail(environmentId, botId).data?.bot;
  const project = useProjects().find(
    (entry) => entry.environmentId === environmentId && entry.id === bot?.defaultProjectId,
  );
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia>
          <BotAvatar size="md" icon={bot?.icon} />
        </EmptyMedia>
        <EmptyTitle>
          <span className="wrap-anywhere">{bot?.name ?? <T>Bot</T>}</span>
        </EmptyTitle>
        <EmptyDescription>
          <span className="line-clamp-2 wrap-anywhere">
            {bot?.soulMarkdown.trim() ||
              (bot && bot.firstRunCompletedAt == null && !readOnly ? (
                <T>
                  Tell me what to take on. I’ll start with one real task and draft my SOUL.md for
                  you.
                </T>
              ) : (
                <T>Ready to help</T>
              ))}
          </span>
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        {project || bot?.modelSelection || readOnly ? (
          <div className="flex max-w-full flex-wrap justify-center gap-1.5">
            {project ? (
              <Badge variant="secondary">
                <span className="max-w-44 truncate">{project.title}</span>
              </Badge>
            ) : null}
            {bot?.modelSelection ? (
              <Badge variant="secondary">
                <span className="max-w-44 truncate">{bot.modelSelection.model}</span>
              </Badge>
            ) : null}
            {readOnly ? (
              <Badge variant="secondary">
                <T>Read-only</T>
              </Badge>
            ) : null}
          </div>
        ) : null}
        <Button size="sm" variant="outline" aria-haspopup="dialog" onClick={onInspect}>
          <T>Edit soul &amp; memory</T>
        </Button>
      </EmptyContent>
    </Empty>
  );
}
