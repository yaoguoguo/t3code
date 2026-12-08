import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import {
  botLinearInput,
  recentLinearActors,
  type BotLinearDraft,
} from "@t3tools/client-runtime/bots";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { webhookAddress } from "@t3tools/client-runtime/webhook-address";
import type { BotId, EnvironmentId, LinearWhoCanAskMode } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { ExternalLinkIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useEnvironmentHttpBaseUrl } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel } from "../ui/collapsible";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { botCardClass, BotDisclosure } from "./BotFields";

type Props = { environmentId: EnvironmentId; botId: BotId };
const linearName = "Linear";
const teamKeysExample = "ENG, DESIGN";

export function BotLinearSection(props: Props) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const query = useEnvironmentQuery(
    serverEnvironment.botLinearConfig({
      environmentId: props.environmentId,
      input: { botId: props.botId },
    }),
  );
  const config = query.data?.config;
  const active = config?.enabled && !config.blockedByPolicy;
  return (
    <section aria-label={linearName} className={botCardClass}>
      <Collapsible open={open} onOpenChange={setOpen}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <BotDisclosure>{linearName}</BotDisclosure>
          {query.data !== null && (
            <Badge variant={active ? "success" : "secondary"}>
              {config == null ? gt`Not connected` : active ? gt`Enabled` : gt`Paused`}
            </Badge>
          )}
        </div>
        <CollapsiblePanel animate={false}>{open && <LinearForm {...props} />}</CollapsiblePanel>
      </Collapsible>
    </section>
  );
}

function LinearForm({ environmentId, botId }: Props) {
  const gt = useGT();
  const messages = useMessages();
  const httpBaseUrl = useEnvironmentHttpBaseUrl(environmentId);
  const target = { environmentId, input: { botId } };
  const query = useEnvironmentQuery(serverEnvironment.botLinearConfig(target), messages);
  const config = query.data?.config ?? null;
  const bindings = useEnvironmentQuery(
    config ? serverEnvironment.botLinearBindings(target) : null,
    messages,
  );
  const canSave = useAtomValue(serverEnvironment.botsLinearUpsert.permissionAtom(environmentId));
  const canTest = useAtomValue(
    serverEnvironment.botsLinearTestConnection.permissionAtom(environmentId),
  );
  const canRotate = useAtomValue(
    serverEnvironment.botsLinearRotateWebhookToken.permissionAtom(environmentId),
  );
  const canDelete = useAtomValue(serverEnvironment.botsLinearDelete.permissionAtom(environmentId));
  const save = useAtomCommand(serverEnvironment.botsLinearUpsert, { reportFailure: false });
  const test = useAtomCommand(serverEnvironment.botsLinearTestConnection, { reportFailure: false });
  const rotate = useAtomCommand(serverEnvironment.botsLinearRotateWebhookToken, {
    reportFailure: false,
  });
  const remove = useAtomCommand(serverEnvironment.botsLinearDelete, { reportFailure: false });
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const [draft, setDraft] = useState<BotLinearDraft>({});
  const [actorDraft, setActorDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<"rotate" | "disconnect" | null>(null);

  const input = botLinearInput(botId, config, draft);
  const dirty = Object.keys(draft).length > 0;
  const blocked = Boolean(config?.blockedByPolicy);
  const disabled = !canSave || busy || blocked;
  const allowed = input.allowedActorIds;
  const allowlisted = input.whoCanAskMode === "allowlist";
  const rows = bindings.data?.bindings ?? [];
  const recent = recentLinearActors(rows, allowed);
  const canAdd = (value: string) =>
    !disabled &&
    allowed.length < 200 &&
    value !== "" &&
    !allowed.some((id) => id.toLowerCase() === value.toLowerCase());
  const add = (value: string) => {
    if (!canAdd(value)) return;
    setDraft({ ...draft, allowedActorIds: [...allowed, value] });
    setActorDraft("");
  };
  const perform = async <A, E>(
    command: () => Promise<AtomCommandResult<A, E>>,
    done: (result: A) => void,
  ) => {
    setBusy(true);
    setError(null);
    const result = await command();
    setBusy(false);
    if (result._tag === "Success") done(result.value);
    else if (!isAtomCommandInterrupted(result)) {
      setError(
        errorDisplayMessage(squashAtomCommandFailure(result), messages) ??
          gt`The Linear request failed.`,
      );
    }
  };
  if (query.data === null)
    return (
      <div className="space-y-2 pt-3">
        <p role={query.error ? "alert" : "status"} className="text-sm text-muted-foreground">
          {query.error ?? gt`Loading Linear channel…`}
        </p>
        {query.error && (
          <Button size="sm" variant="outline" onClick={query.refresh}>{gt`Retry`}</Button>
        )}
      </div>
    );

  const endpoint =
    config && canRotate && config.webhook.path.split("/").length === 5
      ? webhookAddress(config.webhook, httpBaseUrl, messages)
      : null;
  const rotateToken = gt`Rotate URL token`;
  const disconnect = gt`Disconnect`;
  const whoCanAsk = gt`Who can ask`;
  const everyone = gt`Everyone`;
  const onlyAllowed = gt`Only allowed Linear users`;

  return (
    <div className="space-y-4 pt-3">
      <p className="text-sm text-muted-foreground">{gt`Linear events can start runs on this environment. Only connect teams and users you trust.`}</p>
      {config?.blockedByPolicy && (
        <p role="status" className="text-sm">
          {config.blockedByPolicy}
        </p>
      )}
      <LinearSwitch
        label={gt`Enable Linear channel`}
        value={input.enabled}
        disabled={disabled}
        onChange={(enabled) => setDraft({ ...draft, enabled })}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <SecretField
          label={gt`Linear API key`}
          value={draft.apiKey ?? ""}
          stored={Boolean(config?.hasApiKey)}
          disabled={disabled}
          cleared={draft.clearApiKey ?? false}
          onChange={(apiKey) => setDraft({ ...draft, apiKey, clearApiKey: false })}
          onClear={() => setDraft({ ...draft, apiKey: "", clearApiKey: !draft.clearApiKey })}
        />
        <SecretField
          label={gt`Webhook signing secret`}
          value={draft.signingSecret ?? ""}
          stored={Boolean(config?.hasSigningSecret)}
          disabled={disabled}
          cleared={draft.clearSigningSecret ?? false}
          onChange={(signingSecret) =>
            setDraft({ ...draft, signingSecret, clearSigningSecret: false })
          }
          onClear={() =>
            setDraft({ ...draft, signingSecret: "", clearSigningSecret: !draft.clearSigningSecret })
          }
        />
      </div>
      <p className="text-sm text-muted-foreground">{gt`Without a Bot API key, T3 Code uses the environment’s connected Linear account. A signing secret verifies that requests came from Linear.`}</p>

      <div className="space-y-3 border-t border-border pt-3">
        <h3 className="text-sm font-medium">{gt`Linear triggers`}</h3>
        <LinearSwitch
          label={gt`Mention in comments`}
          value={input.triggerMention}
          disabled={disabled}
          onChange={(triggerMention) => setDraft({ ...draft, triggerMention })}
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <LinearField
            label={gt`Mention handle`}
            value={draft.mentionHandle ?? input.mentionHandle}
            disabled={disabled || !input.triggerMention}
            placeholder={gt`Uses the Bot name by default`}
            onChange={(mentionHandle) => setDraft({ ...draft, mentionHandle })}
          />
          <LinearField
            label={gt`Label trigger`}
            value={draft.label ?? input.triggerLabel ?? ""}
            disabled={disabled}
            placeholder="bot:scout"
            onChange={(label) => setDraft({ ...draft, label })}
          />
        </div>
        <LinearSwitch
          label={gt`New issues`}
          value={input.triggerOnIssueCreated}
          disabled={disabled}
          onChange={(triggerOnIssueCreated) => setDraft({ ...draft, triggerOnIssueCreated })}
        />
        <LinearSwitch
          label={gt`Assignee changes`}
          value={input.triggerOnAssigned}
          disabled={disabled}
          onChange={(triggerOnAssigned) => setDraft({ ...draft, triggerOnAssigned })}
        />
        <LinearSwitch
          label={gt`State changes`}
          value={input.triggerOnStateChanged}
          disabled={disabled}
          onChange={(triggerOnStateChanged) => setDraft({ ...draft, triggerOnStateChanged })}
        />
        <LinearField
          label={gt`Team keys`}
          value={draft.teams ?? input.teamKeys.join(", ")}
          disabled={disabled}
          placeholder={teamKeysExample}
          onChange={(teams) => setDraft({ ...draft, teams })}
        />
        <p className="text-sm text-muted-foreground">{gt`Separate team keys with commas. Leave blank to accept events from all teams.`}</p>
      </div>

      <div className="space-y-2 border-t border-border pt-3">
        <h3 className="text-sm font-medium">{whoCanAsk}</h3>
        <Select
          value={input.whoCanAskMode}
          disabled={disabled}
          onValueChange={(whoCanAskMode: LinearWhoCanAskMode | null) => {
            if (whoCanAskMode) setDraft({ ...draft, whoCanAskMode });
          }}
        >
          <SelectTrigger aria-label={whoCanAsk}>
            <SelectValue>{allowlisted ? onlyAllowed : everyone}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            <SelectItem value="everyone">{everyone}</SelectItem>
            <SelectItem value="allowlist">{onlyAllowed}</SelectItem>
          </SelectPopup>
        </Select>
        {allowlisted && (
          <>
            <p className="text-sm text-muted-foreground">{gt`An empty list blocks everyone. Use verified webhook signatures with an allowlist.`}</p>
            <ul className="flex flex-wrap gap-2">
              {allowed.map((actor) => (
                <li className="flex min-w-0 items-center gap-1" key={actor}>
                  <span className="min-w-0 text-sm break-all">{actor}</span>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={gt`Remove ${{ actor }}`}
                    disabled={disabled}
                    onClick={() =>
                      setDraft({ ...draft, allowedActorIds: allowed.filter((id) => id !== actor) })
                    }
                  >
                    <XIcon />
                  </Button>
                </li>
              ))}
            </ul>
            <LinearField
              label={gt`Linear user ID or email`}
              value={actorDraft}
              disabled={disabled}
              onChange={setActorDraft}
            />
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={!canAdd(actorDraft.trim())}
                onClick={() => add(actorDraft.trim())}
              >{gt`Add user`}</Button>
              {recent.map(({ id, name }) => (
                <Button
                  key={id}
                  size="sm"
                  variant="outline"
                  disabled={!canAdd(id)}
                  onClick={() => add(id)}
                >{gt`Add ${{ name }}`}</Button>
              ))}
            </div>
          </>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        {canSave && (
          <Button
            size="sm"
            disabled={
              disabled || (config !== null && !dirty) || (allowlisted && actorDraft.trim() !== "")
            }
            onClick={() =>
              void perform(
                () => save({ environmentId, input }),
                () => setDraft({}),
              )
            }
          >{gt`Save Linear channel`}</Button>
        )}
        {config && canTest && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy || dirty || blocked}
            onClick={() =>
              void perform(
                () => test(target),
                (result) => setError(result.error),
              )
            }
          >{gt`Test connection`}</Button>
        )}
        {config && canDelete && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => setConfirmation("disconnect")}
          >
            {disconnect}
          </Button>
        )}
      </div>
      {config?.viewerName && config.orgName && (
        <p role="status" className="text-sm break-words">
          {gt`Verified as ${{ viewer: config.viewerName }} in ${{ workspace: config.orgName }}.`}
        </p>
      )}
      {(error ?? config?.lastError) && (
        <p role="alert" className="text-sm text-destructive-foreground">
          {error ?? config?.lastError}
        </p>
      )}

      {endpoint && (
        <div className="space-y-2 border-t border-border pt-3">
          <label className="block space-y-1.5 text-sm">
            <span className="block">{gt`Webhook URL`}</span>
            <Input value={endpoint.address} readOnly spellCheck={false} />
          </label>
          <p className="text-sm text-muted-foreground">{gt`In Linear’s API settings, create a webhook for Issue and Comment events. Linear requires a public HTTPS URL.`}</p>
          {endpoint.note && <p className="text-sm text-muted-foreground">{endpoint.note}</p>}
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => copyToClipboard(endpoint.address)}>
              {isCopied ? gt`Copied` : gt`Copy`}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={busy || blocked}
              onClick={() => setConfirmation("rotate")}
            >
              {rotateToken}
            </Button>
          </div>
        </div>
      )}

      {config && (
        <div className="space-y-2 border-t border-border pt-3">
          <h3 className="text-sm font-medium">{gt`Connected Linear issues`}</h3>
          {bindings.error ? (
            <p role="alert" className="text-sm">
              {bindings.error}
            </p>
          ) : bindings.data && rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">{gt`No issues linked yet.`}</p>
          ) : null}
          <ul className="space-y-2">
            {rows.map((binding) => (
              <li
                key={binding.issueId}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm"
              >
                <Link
                  to="/$environmentId/$threadId"
                  params={{ environmentId, threadId: binding.threadId }}
                  className="min-w-0 break-words underline"
                >
                  {binding.issueIdentifier}
                  {binding.issueTitle ? `: ${binding.issueTitle}` : ""}
                </Link>
                {binding.issueUrl && (
                  <a
                    href={binding.issueUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-muted-foreground underline"
                  >
                    {gt`Open in Linear`} <ExternalLinkIcon className="size-3" aria-hidden />
                  </a>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      <AlertDialog
        open={confirmation !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmation(null);
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirmation === "rotate" ? gt`Rotate URL token?` : gt`Disconnect Linear?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirmation === "rotate"
                ? gt`The old URL stops working immediately. Update your webhook in Linear.`
                : gt`This removes the channel credentials and issue links. T3 conversations are kept.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>{gt`Cancel`}</AlertDialogClose>
            <Button
              variant="destructive"
              onClick={() => {
                setConfirmation(null);
                if (confirmation === "rotate")
                  void perform(
                    () => rotate(target),
                    () => undefined,
                  );
                else if (confirmation === "disconnect")
                  void perform(
                    () => remove(target),
                    () => {
                      setDraft({});
                      setActorDraft("");
                    },
                  );
              }}
            >
              {confirmation === "rotate" ? rotateToken : disconnect}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </div>
  );
}

function LinearSwitch({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: boolean;
  disabled: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex items-center justify-between gap-3 text-sm">
      {label}
      <Switch checked={value} disabled={disabled} onCheckedChange={onChange} />
    </label>
  );
}

function LinearField({
  label,
  value,
  disabled,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <label className="block min-w-0 space-y-1.5 text-sm">
      <span className="block">{label}</span>
      <Input
        value={value}
        disabled={disabled}
        maxLength={256}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

function SecretField({
  label,
  stored,
  value,
  disabled,
  cleared,
  onChange,
  onClear,
}: {
  label: string;
  stored: boolean;
  value: string;
  disabled: boolean;
  cleared: boolean;
  onChange: (value: string) => void;
  onClear: () => void;
}) {
  const gt = useGT();
  return (
    <div className="flex min-w-0 flex-wrap items-end gap-2">
      <label className="min-w-0 flex-1 space-y-1.5 text-sm">
        <span className="block">{label}</span>
        <Input
          type="password"
          autoComplete="new-password"
          value={value}
          disabled={disabled}
          maxLength={4096}
          placeholder={cleared ? gt`Removed on save` : stored ? gt`Already stored` : undefined}
          onChange={(event) => onChange(event.target.value)}
        />
      </label>
      {stored && (
        <Button variant="outline" disabled={disabled} onClick={onClear}>
          {cleared ? gt`Undo clear` : gt`Clear`}
        </Button>
      )}
    </div>
  );
}
