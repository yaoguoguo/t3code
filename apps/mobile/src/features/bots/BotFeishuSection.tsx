import { useAtomValue } from "@effect/atom-react";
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
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { AppText, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import * as Dialog from "../../components/ui/Dialog";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { SettingsSection } from "../settings/components/SettingsSection";

type Props = { environmentId: EnvironmentId; botId: BotId };

export function BotFeishuSection(props: Props) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <SettingsSection title={gt`Feishu / Lark`}>
      <View className="gap-4 px-4 py-3">
        <Button
          label={open ? gt`Hide Feishu channel` : gt`Manage Feishu channel`}
          onPress={() => setOpen(!open)}
        />
        {open && <FeishuForm {...props} />}
      </View>
    </SettingsSection>
  );
}

function FeishuForm({ environmentId, botId }: Props) {
  const gt = useGT();
  const messages = useMessages();
  const selectDetail = useSelectWorkspaceDetail();
  const target = { environmentId, input: { botId } };
  const query = useEnvironmentQuery(serverEnvironment.botFeishuConfig(target));
  const config = query.data?.config ?? null;
  const bindings = useEnvironmentQuery(config ? serverEnvironment.botFeishuBindings(target) : null);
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
  const [draft, setDraft] = useState<BotFeishuDraft>({});
  const [senderDraft, setSenderDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [verified, setVerified] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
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
      <View className="gap-2">
        <AppText className="text-foreground-muted">
          {query.error ?? gt`Loading Feishu channel…`}
        </AppText>
        {query.error && <Button label={gt`Retry`} onPress={query.refresh} />}
      </View>
    );
  return (
    <View className="gap-4">
      <AppText className="text-foreground-muted">{gt`Messages in connected chats can start runs on this environment. Only connect chats and participants you trust.`}</AppText>
      {config?.blockedByPolicy !== undefined && <AppText>{config.blockedByPolicy}</AppText>}
      <FeishuSwitch
        label={gt`Enable Feishu channel`}
        value={input.enabled}
        disabled={disabled}
        onChange={(enabled) => setDraft({ ...draft, enabled })}
      />
      <FeishuOptions
        label={gt`Region`}
        value={input.domain}
        disabled={disabled}
        options={[
          ["feishu", gt`Feishu (open.feishu.cn)`],
          ["lark", gt`Lark (open.larksuite.com)`],
        ]}
        onChange={(domain) => setDraft({ ...draft, domain })}
      />
      <FeishuInput
        label={gt`App ID`}
        value={draft.appId ?? config?.appId ?? ""}
        disabled={disabled}
        onChange={(appId) => setDraft({ ...draft, appId })}
      />
      <FeishuInput
        label={gt`App Secret`}
        value={draft.appSecret ?? ""}
        disabled={disabled}
        secret
        stored={config?.hasAppSecret === true && !identityChanged}
        onChange={(appSecret) => setDraft({ ...draft, appSecret })}
      />
      <FeishuInput
        label={gt`Encrypt Key`}
        value={draft.encryptKey ?? ""}
        disabled={disabled}
        secret
        stored={config?.hasEncryptKey === true && !identityChanged}
        cleared={draft.clearEncryptKey === true}
        onChange={(encryptKey) => setDraft({ ...draft, encryptKey, clearEncryptKey: false })}
        onClear={() =>
          setDraft({ ...draft, encryptKey: "", clearEncryptKey: !draft.clearEncryptKey })
        }
      />
      <FeishuInput
        label={gt`Verification Token`}
        value={draft.verificationToken ?? ""}
        disabled={disabled}
        secret
        stored={config?.hasVerificationToken === true && !identityChanged}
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
      <FeishuSwitch
        label={gt`Require @mention in group chats`}
        value={input.requireMentionInGroup}
        disabled={disabled}
        onChange={(requireMentionInGroup) => setDraft({ ...draft, requireMentionInGroup })}
      />
      <FeishuOptions
        label={gt`Direct message thread mode`}
        value={input.dmThreadMode}
        disabled={disabled}
        options={[
          ["primary", gt`Primary chat`],
          ["per_chat", gt`Separate thread per chat`],
        ]}
        onChange={(dmThreadMode) => setDraft({ ...draft, dmThreadMode })}
      />
      {input.dmThreadMode === "primary" && (
        <AppText className="text-foreground-muted">
          {gt`Primary chat mode links one direct chat to the Bot’s existing conversation. Use separate threads for multiple direct chats.`}
        </AppText>
      )}
      <FeishuOptions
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
        <View className="gap-2">
          <AppText className="text-foreground-muted">{gt`An empty list blocks all senders.`}</AppText>
          <View className="flex-row flex-wrap gap-2">
            {allowed.map((openId) => (
              <Chip
                key={openId}
                label={gt`Remove ${{ openId }}`}
                disabled={disabled}
                onPress={() =>
                  setDraft({
                    ...draft,
                    allowedSenderOpenIds: allowed.filter((id) => id !== openId),
                  })
                }
              />
            ))}
          </View>
          <FeishuInput
            label={gt`Feishu open_id`}
            value={senderDraft}
            disabled={disabled || atSenderLimit}
            onChange={setSenderDraft}
          />
          <Button
            label={gt`Add sender`}
            disabled={!canAdd(senderDraft.trim())}
            onPress={() => addSender(senderDraft.trim())}
          />
          {recentSenders.length > 0 && (
            <View className="gap-2">
              <AppText className="text-foreground-muted">{gt`Recent senders`}</AppText>
              <View className="flex-row flex-wrap gap-2">
                {recentSenders.map((openId) => (
                  <Chip
                    key={openId}
                    label={gt`Add ${{ openId }}`}
                    disabled={!canAdd(openId)}
                    onPress={() => addSender(openId)}
                  />
                ))}
              </View>
            </View>
          )}
        </View>
      )}
      <View className="flex-row flex-wrap gap-2">
        {canSave && (
          <Button
            label={gt`Save Feishu channel`}
            tone="primary"
            disabled={
              disabled ||
              !dirty ||
              (allowlisted && senderDraft.trim() !== "") ||
              !input.appId ||
              (!input.appSecret && (identityChanged || !config?.hasAppSecret))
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
            disabled={busy || dirty || Boolean(config.blockedByPolicy)}
            onPress={() =>
              void perform(
                () => test(target),
                (value) => {
                  setVerified(value.ok);
                  setError(value.error);
                },
              )
            }
          />
        )}
        {config && canDelete && (
          <Button
            label={gt`Disconnect`}
            disabled={busy}
            onPress={() =>
              Dialog.confirm({
                title: gt`Disconnect Feishu?`,
                message: gt`This removes the channel credentials and chat links. T3 conversations are kept.`,
                confirmText: gt`Disconnect`,
                destructive: true,
                onConfirm: () =>
                  void perform(
                    () => remove(target),
                    () => setDraft({}),
                  ),
              })
            }
          />
        )}
      </View>
      {config?.botOpenId && (
        <AppText selectable>
          {config.botAppName} · {config.botOpenId}
        </AppText>
      )}
      {verified && <AppText>{gt`Feishu connection verified.`}</AppText>}
      {(error ?? config?.lastError) && (
        <AppText accessibilityRole="alert" className="text-danger-text">
          {error ?? config?.lastError}
        </AppText>
      )}
      {endpoint && canRotate && (
        <View className="gap-2 border-t border-border-subtle pt-3">
          <AppText className="font-t3-medium">{gt`Webhook URL`}</AppText>
          <AppText selectable>{endpoint}</AppText>
          {config?.webhook.url === null && (
            <AppText className="text-foreground-muted">
              {gt`Add this path to the public HTTPS origin of your T3 Code environment.`}
            </AppText>
          )}
          <View className="flex-row flex-wrap gap-2">
            <Button
              label={copied === endpoint ? gt`Copied` : gt`Copy`}
              onPress={() => {
                void tryCopyTextWithHaptic(endpoint).then((ok) => {
                  if (ok) setCopied(endpoint);
                });
              }}
            />
            <Button
              label={gt`Rotate URL token`}
              disabled={busy || Boolean(config?.blockedByPolicy)}
              onPress={() =>
                Dialog.confirm({
                  title: gt`Rotate URL token?`,
                  message: gt`The old URL stops working immediately. Update the event subscription in Feishu or Lark.`,
                  confirmText: gt`Rotate URL token`,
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
          <AppText className="font-t3-medium">{gt`Connected Feishu chats`}</AppText>
          {bindings.error ? (
            <AppText accessibilityRole="alert">{bindings.error}</AppText>
          ) : bindings.data?.bindings.length === 0 ? (
            <AppText className="text-foreground-muted">{gt`No chats linked yet.`}</AppText>
          ) : null}
          {bindings.data?.bindings.map((binding) => (
            <Pressable
              key={JSON.stringify([binding.externalChatId, binding.externalRootId])}
              accessibilityRole="link"
              className="min-h-12 flex-row items-center gap-2 py-2 active:opacity-70"
              onPress={() =>
                selectDetail({
                  name: "Thread",
                  params: { environmentId, threadId: binding.threadId },
                })
              }
            >
              <Chip label={binding.chatType === "p2p" ? gt`DM` : gt`Group`} />
              <View className="min-w-0 flex-1">
                <AppText numberOfLines={2}>
                  {binding.externalChatId}
                  {binding.externalRootId && ` / ${binding.externalRootId}`}
                </AppText>
                <AppText className="text-foreground-muted">
                  {new Date(binding.updatedAt).toLocaleString()}
                </AppText>
              </View>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}

function FeishuInput({
  label,
  value,
  disabled,
  secret,
  stored,
  cleared,
  onChange,
  onClear,
}: {
  label: string;
  value: string;
  disabled: boolean;
  secret?: boolean;
  stored?: boolean;
  cleared?: boolean;
  onChange: (value: string) => void;
  onClear?: () => void;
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
          secureTextEntry={secret ?? false}
          onChangeText={onChange}
          maxLength={secret ? 4096 : 256}
          autoCapitalize="none"
          autoCorrect={false}
          placeholder={cleared ? gt`Removed on save` : stored ? gt`Already stored` : undefined}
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

function FeishuSwitch({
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

function FeishuOptions<V extends string>({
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
    <View className="gap-2">
      <AppText className="font-t3-medium">{label}</AppText>
      <View className="flex-row flex-wrap gap-2">
        {options.map(([key, title]) => (
          <Pressable
            key={key}
            accessibilityRole="radio"
            accessibilityState={{ checked: value === key, disabled }}
            className={
              value === key
                ? "min-h-11 justify-center rounded-lg border border-primary px-3 py-2"
                : "min-h-11 justify-center rounded-lg border border-border-subtle px-3 py-2"
            }
            disabled={disabled}
            onPress={() => onChange(key)}
          >
            <AppText className={value === key ? "text-primary-text" : "text-foreground"}>
              {title}
            </AppText>
          </Pressable>
        ))}
      </View>
    </View>
  );
}
