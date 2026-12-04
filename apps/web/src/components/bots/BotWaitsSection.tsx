import { useAtomValue } from "@effect/atom-react";
import { botWaitKindLabels, botWaitStatusLabels } from "@t3tools/client-runtime/bots";
import type { BotId, EnvironmentId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { useClientSettings } from "~/hooks/useSettings";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { formatDateTimeTimestamp } from "~/timestampFormat";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { botCardClass } from "./BotFields";

export function BotWaitsSection({
  environmentId,
  botId,
}: {
  environmentId: EnvironmentId;
  botId: BotId;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [includeEnded, setIncludeEnded] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const query = useEnvironmentQuery(
    serverEnvironment.botWaits({ environmentId, input: { botId, includeEnded } }),
    messages,
  );
  const canCancel = useAtomValue(serverEnvironment.botsCancelWait.permissionAtom(environmentId));
  const cancel = useAtomCommand(serverEnvironment.botsCancelWait);
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const cancelWait = async (waitId: string) => {
    setCancelling(true);
    await cancel({ environmentId, input: { botId, waitId } }).finally(() => setCancelling(false));
  };

  return (
    <section className={botCardClass} aria-label={gt`Active waits`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{gt`Active waits`}</h3>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox
            checked={includeEnded}
            onCheckedChange={(value) => setIncludeEnded(value === true)}
          />
          {gt`Include ended waits`}
        </label>
      </div>
      {query.error ? (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-destructive-foreground">
            {query.error}
          </p>
          <Button size="sm" variant="outline" onClick={query.refresh}>{gt`Retry`}</Button>
        </div>
      ) : null}
      {query.data === null && !query.error ? (
        <p className="text-sm text-muted-foreground">{gt`Loading waits…`}</p>
      ) : null}
      {query.data?.waits.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {includeEnded ? gt`No waits yet` : gt`No active waits`}
        </p>
      ) : null}
      <ul className="divide-y divide-border/70">
        {query.data?.waits.map((wait) => (
          <li key={wait.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant="outline">{messages(botWaitKindLabels[wait.kind])}</Badge>
                <Badge variant="secondary">{messages(botWaitStatusLabels[wait.status])}</Badge>
                {wait.itemNumber != null ? (
                  <Badge variant="outline">{gt`Item #${{ number: wait.itemNumber }}`}</Badge>
                ) : null}
              </div>
              <p className="wrap-anywhere text-sm font-medium">{wait.label}</p>
              {wait.prUrl?.startsWith("https://github.com/") ? (
                <a
                  className="wrap-anywhere text-sm underline underline-offset-2"
                  href={wait.prUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  {wait.prUrl}
                </a>
              ) : null}
              <p className="text-xs text-muted-foreground">
                <time dateTime={wait.wakeAt}>
                  {wait.kind === "timer"
                    ? gt`Wake time: ${{ time: formatDateTimeTimestamp(wait.wakeAt, timestampFormat) }}`
                    : gt`Deadline: ${{ time: formatDateTimeTimestamp(wait.wakeAt, timestampFormat) }}`}
                </time>
              </p>
              {wait.outcomeSummary ? (
                <p className="wrap-anywhere text-sm text-muted-foreground">{wait.outcomeSummary}</p>
              ) : null}
            </div>
            {canCancel && wait.status === "waiting" ? (
              <Button
                size="sm"
                variant="outline"
                disabled={cancelling}
                onClick={() => void cancelWait(wait.id)}
              >
                {gt`Cancel wait`}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
