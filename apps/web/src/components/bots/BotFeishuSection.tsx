import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import {
  botFeishuInput,
  recentFeishuSenders,
  type BotFeishuDraft,
} from "@t3tools/client-runtime/bots";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { MAX_FEISHU_ALLOWED_SENDERS, type BotId, type EnvironmentId } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { XIcon } from "lucide-react";
import { useState } from "react";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useClientSettings } from "~/hooks/useSettings";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { formatDateTimeTimestamp } from "~/timestampFormat";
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

export function BotFeishuSection(props: Props) {
  const [open, setOpen] = useState(false);
  const query = useEnvironmentQuery(
    serverEnvironment.botFeishuConfig({
      environmentId: props.environmentId,
      input: { botId: props.botId },
    }),
  );
  const config = query.data?.config;
  return (
    <section className={botCardClass}>
      <Collapsible open={open} onOpenChange={setOpen}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <BotDisclosure>
            <T>Feishu / Lark</T>
          </BotDisclosure>
          {query.data !== null ? (
            <Badge variant={config?.enabled && !config.blockedByPolicy ? "success" : "secondary"}>
              {config == null ? (
                <T>Not configured</T>
              ) : config.enabled && !config.blockedByPolicy ? (
                <T>Connected</T>
              ) : (
                <T>Paused</T>
              )}
            </Badge>
          ) : null}
        </div>
        <CollapsiblePanel animate={false}>{open && <FeishuForm {...props} />}</CollapsiblePanel>
      </Collapsible>
    </section>
  );
}

function FeishuForm({ environmentId, botId }: Props) {
  const gt = useGT();
  const messages = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const target = { environmentId, input: { botId } };
  const query = useEnvironmentQuery(serverEnvironment.botFeishuConfig(target), messages);
  const config = query.data?.config ?? null;
  const bindings = useEnvironmentQuery(
    config ? serverEnvironment.botFeishuBindings(target) : null,
    messages,
  );
  const canSave = useAtomValue(serverEnvironment.botsFeishuUpsert.permissionAtom(environmentId));
  const canTest = useAtomValue(
    serverEnvironment.botsFeishuTestConnection.permissionAtom(environmentId),
  );
  const canRotate = useAtomValue(
    serverEnvironment.botsFeishuRotateWebhookToken.permissionAtom(environmentId),
  );
  const canDelete = useAtomValue(serverEnvironment.botsFeishuDelete.permissionAtom(environmentId));
  const save = useAtomCommand(serverEnvironment.botsFeishuUpsert, { reportFailure: false });
  const test = useAtomCommand(serverEnvironment.botsFeishuTestConnection, { reportFailure: false });
  const rotate = useAtomCommand(serverEnvironment.botsFeishuRotateWebhookToken, {
    reportFailure: false,
  });
  const remove = useAtomCommand(serverEnvironment.botsFeishuDelete, { reportFailure: false });
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const [draft, setDraft] = useState<BotFeishuDraft>({});
  const [senderDraft, setSenderDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [verified, setVerified] = useState(false);
  const [confirmation, setConfirmation] = useState<"disconnect" | "rotate" | null>(null);
  const input = botFeishuInput(botId, config, draft);
  const dirty = Object.keys(draft).length > 0;
  const disabled = busy || !canSave || config?.blockedByPolicy !== undefined;
  const allowed = input.allowedSenderOpenIds ?? [];
  const allowlisted = input.whoCanAskMode === "allowlist";
  const atSenderLimit = allowed.length >= MAX_FEISHU_ALLOWED_SENDERS;
  const canAdd = (openId: string) =>
    !disabled && !atSenderLimit && openId !== "" && !allowed.includes(openId);
  const addSender = (openId: string) => {
    if (!canAdd(openId)) return;
    setDraft({ ...draft, allowedSenderOpenIds: [...allowed, openId] });
    setSenderDraft("");
  };
  const recentSenders = recentFeishuSenders(bindings.data?.bindings ?? [], allowed);
  const identityChanged = config?.appId !== input.appId || config?.domain !== input.domain;
  const endpoint = config?.webhook.url ?? config?.webhook.path;
  const perform = async <A, E>(
    command: () => Promise<AtomCommandResult<A, E>>,
    done: (value: A) => void,
  ) => {
    setBusy(true);
    setError(null);
    setVerified(false);
    const result = await command();
    setBusy(false);
    if (result._tag === "Success") done(result.value);
    else if (!isAtomCommandInterrupted(result))
      setError(
        errorDisplayMessage(squashAtomCommandFailure(result), messages) ??
          gt`The Feishu request failed.`,
      );
  };
  if (query.data === null)
    return (
      <div className="space-y-2 pt-3">
        <p role={query.error ? "alert" : "status"} className="text-sm text-muted-foreground">
          {query.error ?? gt`Loading Feishu channel…`}
        </p>
        {query.error && (
          <Button size="sm" variant="outline" onClick={query.refresh}>
            <T>Retry</T>
          </Button>
        )}
      </div>
    );
  return (
    <div className="space-y-4 pt-3">
      <p className="text-sm text-muted-foreground">
        <T>
          Messages in connected chats can start runs on this environment. Only connect chats and
          participants you trust.
        </T>
      </p>
      {config?.blockedByPolicy !== undefined && (
        <p role="status" className="text-sm">
          {config.blockedByPolicy}
        </p>
      )}
      <label className="flex items-center justify-between gap-3 text-sm">
        <T>Enable Feishu channel</T>
        <Switch
          checked={input.enabled}
          disabled={disabled}
          onCheckedChange={(enabled) => setDraft({ ...draft, enabled })}
        />
      </label>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <FeishuSelect
          label={gt`Region`}
          value={input.domain}
          disabled={disabled}
          options={[
            ["feishu", gt`Feishu (open.feishu.cn)`],
            ["lark", gt`Lark (open.larksuite.com)`],
          ]}
          onChange={(domain) => setDraft({ ...draft, domain })}
        />
        <label className="block min-w-0 space-y-1.5 text-sm">
          <span className="block">
            <T>App ID</T>
          </span>
          <Input
            value={draft.appId ?? config?.appId ?? ""}
            disabled={disabled}
            maxLength={256}
            onChange={(event) => setDraft({ ...draft, appId: event.target.value })}
          />
        </label>
        <SecretField
          label={gt`App Secret`}
          stored={config?.hasAppSecret === true && !identityChanged}
          value={draft.appSecret ?? ""}
          disabled={disabled}
          onChange={(appSecret) => setDraft({ ...draft, appSecret })}
        />
        <SecretField
          label={gt`Encrypt Key`}
          stored={config?.hasEncryptKey === true && !identityChanged}
          value={draft.encryptKey ?? ""}
          disabled={disabled}
          cleared={draft.clearEncryptKey === true}
          onChange={(encryptKey) => setDraft({ ...draft, encryptKey, clearEncryptKey: false })}
          onClear={() =>
            setDraft({ ...draft, encryptKey: "", clearEncryptKey: !draft.clearEncryptKey })
          }
        />
        <SecretField
          label={gt`Verification Token`}
          stored={config?.hasVerificationToken === true && !identityChanged}
          value={draft.verificationToken ?? ""}
          disabled={disabled}
          cleared={draft.clearVerificationToken === true}
          onChange={(verificationToken) =>
            setDraft({ ...draft, verificationToken, clearVerificationToken: false })
          }
          onClear={() =>
            setDraft({
              ...draft,
              verificationToken: "",
              clearVerificationToken: !draft.clearVerificationToken,
            })
          }
        />
        <FeishuSelect
          label={gt`Direct message thread mode`}
          value={input.dmThreadMode}
          disabled={disabled}
          options={[
            ["primary", gt`Primary chat`],
            ["per_chat", gt`Separate thread per chat`],
          ]}
          onChange={(dmThreadMode) => setDraft({ ...draft, dmThreadMode })}
        />
      </div>
      {input.dmThreadMode === "primary" && (
        <p className="text-sm text-muted-foreground">
          <T>
            Primary chat mode links one direct chat to the Bot’s existing conversation. Use separate
            threads for multiple direct chats.
          </T>
        </p>
      )}
      <label className="flex items-center justify-between gap-3 text-sm">
        <T>Require @mention in group chats</T>
        <Switch
          checked={input.requireMentionInGroup}
          disabled={disabled}
          onCheckedChange={(requireMentionInGroup) => setDraft({ ...draft, requireMentionInGroup })}
        />
      </label>
      <FeishuSelect
        label={gt`Who can ask`}
        value={input.whoCanAskMode ?? "everyone"}
        disabled={disabled}
        options={[
          ["everyone", gt`Everyone in connected chats`],
          ["allowlist", gt`Only allowed users`],
        ]}
        onChange={(whoCanAskMode) => setDraft({ ...draft, whoCanAskMode })}
      />
      {allowlisted && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            <T>An empty list blocks all senders.</T>
          </p>
          <div className="flex flex-wrap gap-2">
            {allowed.map((openId) => (
              <Badge
                key={openId}
                variant="secondary"
                size="control"
                render={
                  <button
                    type="button"
                    aria-label={gt`Remove ${{ openId }}`}
                    disabled={disabled}
                    onClick={() =>
                      setDraft({
                        ...draft,
                        allowedSenderOpenIds: allowed.filter((id) => id !== openId),
                      })
                    }
                  />
                }
              >
                <span className="max-w-48 truncate">{openId}</span>
                <XIcon />
              </Badge>
            ))}
          </div>
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              addSender(senderDraft.trim());
            }}
          >
            <label className="min-w-36 flex-1 space-y-1.5 text-sm font-medium">
              <span className="block">
                <T>Feishu open_id</T>
              </span>
              <Input
                value={senderDraft}
                maxLength={512}
                disabled={disabled || atSenderLimit}
                onChange={(event) => setSenderDraft(event.target.value)}
              />
            </label>
            <Button type="submit" variant="outline" disabled={!canAdd(senderDraft.trim())}>
              <T>Add sender</T>
            </Button>
          </form>
          {recentSenders.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-xs text-muted-foreground">
                <T>Recent senders</T>
              </p>
              <div className="flex flex-wrap gap-1.5">
                {recentSenders.map((openId) => (
                  <Button
                    key={openId}
                    size="xs"
                    variant="outline"
                    disabled={!canAdd(openId)}
                    onClick={() => addSender(openId)}
                  >{gt`Add ${{ openId }}`}</Button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {canSave && (
          <Button
            size="sm"
            disabled={
              disabled ||
              !dirty ||
              (allowlisted && senderDraft.trim() !== "") ||
              !input.appId ||
              (!input.appSecret && (identityChanged || !config?.hasAppSecret))
            }
            onClick={() =>
              void perform(
                () => save({ environmentId, input }),
                () => setDraft({}),
              )
            }
          >
            <T>Save Feishu channel</T>
          </Button>
        )}
        {config && canTest && (
          <Button
            variant="outline"
            size="sm"
            disabled={busy || dirty || Boolean(config.blockedByPolicy)}
            onClick={() =>
              void perform(
                () => test(target),
                (value) => {
                  setVerified(value.ok);
                  setError(value.error);
                },
              )
            }
          >
            <T>Test connection</T>
          </Button>
        )}
        {config && canDelete && (
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => setConfirmation("disconnect")}
          >
            <T>Disconnect</T>
          </Button>
        )}
      </div>
      {config?.botOpenId && (
        <p role="status" className="text-sm break-all">
          {config.botAppName} · {config.botOpenId}
        </p>
      )}
      {verified && (
        <p role="status" className="text-sm">
          <T>Feishu connection verified.</T>
        </p>
      )}
      {(error ?? config?.lastError) && (
        <p role="alert" className="text-sm text-destructive-foreground">
          {error ?? config?.lastError}
        </p>
      )}
      {endpoint && canRotate && (
        <div className="space-y-2 border-t border-border pt-3">
          <label className="block space-y-1.5 text-sm">
            <span className="block">
              <T>Webhook URL</T>
            </span>
            <Input value={endpoint} readOnly spellCheck={false} />
          </label>
          {config?.webhook.url === null && (
            <p className="text-sm text-muted-foreground">
              <T>Add this path to the public HTTPS origin of your T3 Code environment.</T>
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => copyToClipboard(endpoint)}>
              {isCopied ? <T>Copied</T> : <T>Copy</T>}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={busy || Boolean(config?.blockedByPolicy)}
              onClick={() => setConfirmation("rotate")}
            >
              <T>Rotate URL token</T>
            </Button>
          </div>
        </div>
      )}
      {config && (
        <div className="space-y-2 border-t border-border pt-3">
          <h3 className="text-sm font-medium">
            <T>Connected Feishu chats</T>
          </h3>
          {bindings.error ? (
            <p role="alert" className="text-sm">
              {bindings.error}
            </p>
          ) : bindings.data?.bindings.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              <T>No chats linked yet.</T>
            </p>
          ) : null}
          <ul className="space-y-2">
            {bindings.data?.bindings.map((binding) => (
              <li
                key={JSON.stringify([binding.externalChatId, binding.externalRootId])}
                className="flex flex-wrap items-center gap-2 text-sm"
              >
                <Badge variant="secondary">
                  {binding.chatType === "p2p" ? <T>DM</T> : <T>Group</T>}
                </Badge>
                <Link
                  to="/$environmentId/$threadId"
                  params={{ environmentId, threadId: binding.threadId }}
                  className="min-w-0 break-all underline"
                >
                  {binding.externalChatId}
                  {binding.externalRootId && ` / ${binding.externalRootId}`}
                </Link>
                <time dateTime={binding.updatedAt} className="text-muted-foreground">
                  {formatDateTimeTimestamp(binding.updatedAt, timestampFormat)}
                </time>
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
              {confirmation === "rotate" ? <T>Rotate URL token?</T> : <T>Disconnect Feishu?</T>}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirmation === "rotate" ? (
                <T>
                  The old URL stops working immediately. Update the event subscription in Feishu or
                  Lark.
                </T>
              ) : (
                <T>
                  This removes the channel credentials and chat links. T3 conversations are kept.
                </T>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              <T>Cancel</T>
            </AlertDialogClose>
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
                    () => setDraft({}),
                  );
              }}
            >
              {confirmation === "rotate" ? <T>Rotate URL token</T> : <T>Disconnect</T>}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </div>
  );
}

function FeishuSelect<V extends string>({
  label,
  value,
  disabled,
  options,
  onChange,
}: {
  label: string;
  value: V;
  disabled: boolean;
  options: ReadonlyArray<readonly [V, string]>;
  onChange: (value: V) => void;
}) {
  return (
    <div className="min-w-0 space-y-1.5 text-sm">
      <span className="block">{label}</span>
      <Select
        value={value}
        disabled={disabled}
        onValueChange={(next) => {
          if (next !== null) onChange(next);
        }}
      >
        <SelectTrigger aria-label={label}>
          <SelectValue>{options.find(([key]) => key === value)?.[1]}</SelectValue>
        </SelectTrigger>
        <SelectPopup>
          {options.map(([key, title]) => (
            <SelectItem key={key} value={key}>
              {title}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    </div>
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
  cleared?: boolean;
  onChange: (value: string) => void;
  onClear?: () => void;
}) {
  const gt = useGT();
  return (
    <div className="flex min-w-0 items-end gap-2">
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
      {stored && onClear && (
        <Button variant="outline" disabled={disabled} onClick={onClear}>
          {cleared ? <T>Undo clear</T> : <T>Clear</T>}
        </Button>
      )}
    </div>
  );
}
