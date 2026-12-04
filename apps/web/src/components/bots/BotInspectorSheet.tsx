import { Link } from "@tanstack/react-router";
import type { BotId, EnvironmentId } from "@t3tools/contracts";
import { T } from "gt-react";
import { ExternalLinkIcon } from "lucide-react";
import { Button } from "../ui/button";
import { Sheet, SheetDescription, SheetHeader, SheetPopup, SheetTitle } from "../ui/sheet";
import { BotWorkspace, type BotWorkspaceTab } from "./BotWorkspace";

export function BotInspectorSheet({
  environmentId,
  botId,
  initialTab,
  onClose,
}: {
  environmentId: EnvironmentId;
  botId: BotId;
  initialTab: BotWorkspaceTab;
  onClose: () => void;
}) {
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetPopup side="right" layer="dialog">
        <SheetHeader>
          <SheetTitle>
            <T>Bot inspector</T>
          </SheetTitle>
          <SheetDescription>
            <T>Manage this bot without leaving the conversation.</T>
          </SheetDescription>
          <div>
            <Button
              variant="outline"
              size="sm"
              onClick={onClose}
              render={<Link to="/bots" search={{ env: environmentId, bot: botId }} />}
            >
              <ExternalLinkIcon />
              <T>Open in Bots</T>
            </Button>
          </div>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 sm:px-6">
          <BotWorkspace
            environmentId={environmentId}
            botId={botId}
            initialTab={initialTab}
            onClose={onClose}
            onChatOpened={onClose}
          />
        </div>
      </SheetPopup>
    </Sheet>
  );
}
