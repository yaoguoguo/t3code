import { useAtomValue } from "@effect/atom-react";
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
import type { BotId, EnvironmentId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { AppText, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import * as Dialog from "../../components/ui/Dialog";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { tryOpenWebLink } from "../../lib/openExternalUrl";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { usePreparedConnection } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { SettingsSection } from "../settings/components/SettingsSection";

type Props = { environmentId: EnvironmentId; botId: BotId };
const linearName = "Linear";
const teamKeysExample = "ENG, DESIGN";

export function BotLinearSection(props: Props) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <SettingsSection title={linearName}>
      <View className="gap-4 px-4 py-3">
        <Button
          label={open ? gt`Hide Linear channel` : gt`Manage Linear channel`}
          onPress={() => setOpen(!open)}
        />
        {open && <LinearForm {...props} />}
      </View>
    </SettingsSection>
  );
}

function LinearForm({ environmentId, botId }: Props) {
  const gt = useGT();
  const messages = useMessages();
  const selectDetail = useSelectWorkspaceDetail();
  const connection = usePreparedConnection(environmentId);
  const target = { environmentId, input: { botId } };
  const query = useEnvironmentQuery(serverEnvironment.botLinearConfig(target));
  const config = query.data?.config ?? null;
  const bindings = useEnvironmentQuery(config ? serverEnvironment.botLinearBindings(target) : null);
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
  const [draft, setDraft] = useState<BotLinearDraft>({});
  const [actorDraft, setActorDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const input = botLinearInput(botId, config, draft);
  const dirty = Object.keys(draft).length > 0;
  const blocked = Boolean(config?.blockedByPolicy);
  const disabled = busy || blocked || !canSave;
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
      <View className="gap-2">
        <AppText className="text-foreground-muted">
          {query.error ?? gt`Loading Linear channel…`}
        </AppText>
        {query.error && <Button label={gt`Retry`} onPress={query.refresh} />}
      </View>
    );

  const httpBaseUrl = connection._tag === "Some" ? connection.value.httpBaseUrl : null;
  const endpoint =
    config && canRotate && config.webhook.path.split("/").length === 5
      ? webhookAddress(config.webhook, httpBaseUrl, messages)
      : null;
  const rotateToken = gt`Rotate URL token`;
  const disconnect = gt`Disconnect`;
  return (
    <View className="gap-4">
      <AppText className="text-foreground-muted">{gt`Linear events can start runs on this environment. Only connect teams and users you trust.`}</AppText>
      {config?.blockedByPolicy && <AppText>{config.blockedByPolicy}</AppText>}
      <LinearSwitch
        label={gt`Enable Linear channel`}
        value={input.enabled}
        disabled={disabled}
        onChange={(enabled) => setDraft({ ...draft, enabled })}
      />
      <LinearField
        label={gt`Linear API key`}
        value={draft.apiKey ?? ""}
        stored={Boolean(config?.hasApiKey)}
        secret
        disabled={disabled}
        cleared={draft.clearApiKey ?? false}
        onChange={(apiKey) => setDraft({ ...draft, apiKey, clearApiKey: false })}
        onClear={() => setDraft({ ...draft, apiKey: "", clearApiKey: !draft.clearApiKey })}
      />
      <LinearField
        label={gt`Webhook signing secret`}
        value={draft.signingSecret ?? ""}
        stored={Boolean(config?.hasSigningSecret)}
        secret
        disabled={disabled}
        cleared={draft.clearSigningSecret ?? false}
        onChange={(signingSecret) =>
          setDraft({ ...draft, signingSecret, clearSigningSecret: false })
        }
        onClear={() =>
          setDraft({ ...draft, signingSecret: "", clearSigningSecret: !draft.clearSigningSecret })
        }
      />
      <AppText className="text-foreground-muted">{gt`Without a Bot API key, T3 Code uses the environment’s connected Linear account. A signing secret verifies that requests came from Linear.`}</AppText>
      <View className="gap-3 border-t border-border-subtle pt-3">
        <AppText className="font-t3-medium">{gt`Linear triggers`}</AppText>
        <LinearSwitch
          label={gt`Mention in comments`}
          value={input.triggerMention}
          disabled={disabled}
          onChange={(triggerMention) => setDraft({ ...draft, triggerMention })}
        />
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
        <AppText className="text-foreground-muted">{gt`Separate team keys with commas. Leave blank to accept events from all teams.`}</AppText>
      </View>

      <View className="gap-2 border-t border-border-subtle pt-3">
        <AppText className="font-t3-medium">{gt`Who can ask`}</AppText>
        <View className="flex-row flex-wrap gap-2" accessibilityRole="radiogroup">
          {(
            [
              ["everyone", gt`Everyone`],
              ["allowlist", gt`Only allowed Linear users`],
            ] as const
          ).map(([value, label]) => (
            <Pressable
              key={value}
              accessibilityRole="radio"
              disabled={disabled}
              accessibilityState={{ checked: input.whoCanAskMode === value, disabled }}
              onPress={() => setDraft({ ...draft, whoCanAskMode: value })}
              className={
                input.whoCanAskMode === value
                  ? "min-h-11 justify-center rounded-lg border border-primary px-3 py-2"
                  : "min-h-11 justify-center rounded-lg border border-border-subtle px-3 py-2"
              }
            >
              <AppText>{label}</AppText>
            </Pressable>
          ))}
        </View>
        {allowlisted && (
          <>
            <AppText className="text-foreground-muted">{gt`An empty list blocks everyone. Use verified webhook signatures with an allowlist.`}</AppText>
            <View className="flex-row flex-wrap gap-2">
              {allowed.map((actor) => (
                <Chip
                  key={actor}
                  disabled={disabled}
                  label={gt`Remove ${{ actor }}`}
                  onPress={() =>
                    setDraft({ ...draft, allowedActorIds: allowed.filter((id) => id !== actor) })
                  }
                />
              ))}
            </View>
            <LinearField
              label={gt`Linear user ID or email`}
              value={actorDraft}
              disabled={disabled}
              onChange={setActorDraft}
            />
            <View className="flex-row flex-wrap gap-2">
              <Button
                label={gt`Add user`}
                disabled={!canAdd(actorDraft.trim())}
                onPress={() => add(actorDraft.trim())}
              />
              {recent.map(({ id, name }) => (
                <Chip
                  key={id}
                  disabled={!canAdd(id)}
                  label={gt`Add ${{ name }}`}
                  onPress={() => add(id)}
                />
              ))}
            </View>
          </>
        )}
      </View>

      <View className="flex-row flex-wrap gap-2">
        {canSave && (
          <Button
            label={gt`Save Linear channel`}
            tone="primary"
            disabled={
              disabled || (config !== null && !dirty) || (allowlisted && actorDraft.trim() !== "")
            }
            onPress={() =>
              void perform(
                () => save({ environmentId, input }),
                () => setDraft({}),
              )
            }
          />
        )}
        {config && canTest && (
          <Button
            label={gt`Test connection`}
            disabled={busy || dirty || blocked}
            onPress={() =>
              void perform(
                () => test(target),
                (result) => setError(result.error),
              )
            }
          />
        )}
        {config && canDelete && (
          <Button
            label={disconnect}
            disabled={busy}
            onPress={() =>
              Dialog.confirm({
                title: gt`Disconnect Linear?`,
                message: gt`This removes the channel credentials and issue links. T3 conversations are kept.`,
                confirmText: disconnect,
                destructive: true,
                onConfirm: () =>
                  void perform(
                    () => remove(target),
                    () => {
                      setDraft({});
                      setActorDraft("");
                    },
                  ),
              })
            }
          />
        )}
      </View>
      {config?.viewerName && config.orgName && (
        <AppText>
          {gt`Verified as ${{ viewer: config.viewerName }} in ${{ workspace: config.orgName }}.`}
        </AppText>
      )}
      {(error ?? config?.lastError) && (
        <AppText accessibilityRole="alert" className="text-danger-text">
          {error ?? config?.lastError}
        </AppText>
      )}

      {endpoint && (
        <View className="gap-2 border-t border-border-subtle pt-3">
          <AppText className="font-t3-medium">{gt`Webhook URL`}</AppText>
          <AppText selectable>{endpoint.address}</AppText>
          <AppText className="text-foreground-muted">{gt`In Linear’s API settings, create a webhook for Issue and Comment events. Linear requires a public HTTPS URL.`}</AppText>
          {endpoint.note && <AppText className="text-foreground-muted">{endpoint.note}</AppText>}
          <View className="flex-row flex-wrap gap-2">
            <Button
              label={copied === endpoint.address ? gt`Copied` : gt`Copy`}
              onPress={() => {
                void tryCopyTextWithHaptic(endpoint.address).then((ok) => {
                  if (ok) setCopied(endpoint.address);
                });
              }}
            />
            <Button
              label={rotateToken}
              disabled={busy || blocked}
              onPress={() =>
                Dialog.confirm({
                  title: gt`Rotate URL token?`,
                  message: gt`The old URL stops working immediately. Update your webhook in Linear.`,
                  confirmText: rotateToken,
                  destructive: true,
                  onConfirm: () =>
                    void perform(
                      () => rotate(target),
                      () => setCopied(null),
                    ),
                })
              }
            />
          </View>
        </View>
      )}

      {config && (
        <View className="gap-2 border-t border-border-subtle pt-3">
          <AppText className="font-t3-medium">{gt`Connected Linear issues`}</AppText>
          {bindings.error ? (
            <AppText accessibilityRole="alert">{bindings.error}</AppText>
          ) : bindings.data && rows.length === 0 ? (
            <AppText className="text-foreground-muted">{gt`No issues linked yet.`}</AppText>
          ) : null}
          {rows.map(({ issueId, issueIdentifier, issueTitle, issueUrl, threadId }) => (
            <View key={issueId} className="gap-1 border-b border-border-subtle py-1">
              <Pressable
                accessibilityRole="link"
                className="min-h-11 justify-center active:opacity-70"
                onPress={() =>
                  selectDetail({ name: "Thread", params: { environmentId, threadId } })
                }
              >
                <AppText className="font-t3-medium">
                  {issueIdentifier}
                  {issueTitle ? `: ${issueTitle}` : ""}
                </AppText>
              </Pressable>
              {issueUrl && (
                <Button
                  label={gt`Open in Linear`}
                  size="compact"
                  onPress={() => {
                    void tryOpenWebLink(issueUrl);
                  }}
                />
              )}
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

function LinearField({
  label,
  value,
  disabled,
  secret = false,
  stored,
  cleared,
  onChange,
  onClear,
  placeholder,
}: {
  label: string;
  value: string;
  disabled: boolean;
  secret?: boolean;
  stored?: boolean;
  cleared?: boolean;
  onChange: (value: string) => void;
  onClear?: () => void;
  placeholder?: string;
}) {
  const gt = useGT();
  return (
    <View className="gap-2">
      <AppText className="font-t3-medium">{label}</AppText>
      <View className="flex-row items-center gap-2">
        <AppTextInput
          accessibilityLabel={label}
          value={value}
          editable={!disabled}
          secureTextEntry={secret}
          onChangeText={onChange}
          maxLength={secret ? 4096 : 256}
          autoCapitalize="none"
          autoCorrect={false}
          placeholder={cleared ? gt`Removed on save` : stored ? gt`Already stored` : placeholder}
          className="min-w-0 flex-1 rounded-lg border border-border bg-surface px-3 py-2 text-foreground"
        />
        {stored && onClear && (
          <Button
            size="compact"
            label={cleared ? gt`Undo clear` : gt`Clear`}
            disabled={disabled}
            onPress={onClear}
          />
        )}
      </View>
    </View>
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
    <View className="flex-row items-center justify-between gap-3">
      <AppText className="min-w-0 shrink">{label}</AppText>
      <ThemedSwitch
        accessibilityLabel={label}
        value={value}
        disabled={disabled}
        onValueChange={onChange}
      />
    </View>
  );
}
