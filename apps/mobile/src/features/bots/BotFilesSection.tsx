import { useAtomValue } from "@effect/atom-react";
import { botFileErrorMessage, botMarkdownBytes } from "@t3tools/client-runtime/bots";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import type { BotFileScope, BotId, EnvironmentId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";

type Target = { environmentId: EnvironmentId; botId: BotId };

export function BotFilesSection(props: Target) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <View className="gap-3">
      <Button
        label={gt`Files & topic memories`}
        icon={open ? "chevron.down" : "chevron.right"}
        onPress={() => setOpen(!open)}
      />
      {open ? <BotFilesBrowser {...props} /> : null}
    </View>
  );
}

function BotFilesBrowser({ environmentId, botId }: Target) {
  const gt = useGT();
  const messages = useMessages();
  const [scope, setScope] = useState<BotFileScope>("files");
  const [subpath, setSubpath] = useState("");
  const [selected, setSelected] = useState<{ relativePath: string } | "new" | null>(null);
  const canWrite = useAtomValue(serverEnvironment.botsWriteFile.permissionAtom(environmentId));
  const list = useEnvironmentQuery(
    serverEnvironment.botFiles({ environmentId, input: { botId, scope, subpath } }),
  );
  const navigate = (nextScope: BotFileScope, directory: string) => {
    setScope(nextScope);
    setSubpath(directory);
    setSelected(null);
  };
  return (
    <View className="gap-3 rounded-xl bg-subtle p-3">
      {list.data?.homePath ? (
        <AppText selectable className="font-mono text-sm text-foreground-muted">
          {list.data.homePath}
        </AppText>
      ) : null}
      <View className="flex-row flex-wrap gap-2">
        <Button
          label={gt`Workspace files`}
          tone={scope === "files" ? "primary" : "secondary"}
          onPress={() => navigate("files", "")}
        />
        <Button
          label={gt`Topic memories`}
          tone={scope === "memory" ? "primary" : "secondary"}
          onPress={() => navigate("memory", "")}
        />
      </View>
      {subpath ? (
        <View className="gap-1">
          <AppText selectable className="font-mono text-sm">
            {subpath}/
          </AppText>
          <Button
            label={gt`Up one folder`}
            onPress={() => navigate(scope, subpath.slice(0, Math.max(0, subpath.lastIndexOf("/"))))}
          />
        </View>
      ) : null}
      {list.error ? (
        <AppText accessibilityRole="alert" className="text-danger-text">
          {botFileErrorMessage(list.failure, messages) ?? list.error}
        </AppText>
      ) : null}
      {list.data === null && !list.error ? (
        <AppText className="text-foreground-muted">{gt`Loading files…`}</AppText>
      ) : null}
      {list.data?.entries.length === 0 ? (
        <AppText className="text-foreground-muted">{gt`No files here`}</AppText>
      ) : null}
      {list.data?.entries.map((entry) => (
        <Button
          key={entry.relativePath}
          label={entry.isDirectory ? `${entry.name}/` : entry.name}
          onPress={() =>
            entry.isDirectory
              ? navigate(scope, entry.relativePath)
              : setSelected({ relativePath: entry.relativePath })
          }
        />
      ))}
      <View className="flex-row flex-wrap gap-2">
        {canWrite && list.data !== null ? (
          <Button label={gt`New file`} onPress={() => setSelected("new")} />
        ) : null}
        <Button label={gt`Refresh`} onPress={list.refresh} />
      </View>
      {selected !== null ? (
        <BotFileEditor
          key={JSON.stringify([scope, subpath, selected])}
          environmentId={environmentId}
          botId={botId}
          scope={scope}
          subpath={subpath}
          relativePath={selected === "new" ? null : selected.relativePath}
          existingNames={list.data?.entries.map(({ name }) => name) ?? []}
          close={() => setSelected(null)}
        />
      ) : null}
    </View>
  );
}

function BotFileEditor({
  environmentId,
  botId,
  scope,
  subpath,
  relativePath,
  existingNames,
  close,
}: Target & {
  scope: BotFileScope;
  subpath: string;
  relativePath: string | null;
  existingNames: ReadonlyArray<string>;
  close: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const file = useEnvironmentQuery(
    relativePath === null
      ? null
      : serverEnvironment.botFile({ environmentId, input: { botId, scope, relativePath } }),
  );
  const canWrite = useAtomValue(serverEnvironment.botsWriteFile.permissionAtom(environmentId));
  const canDelete = useAtomValue(serverEnvironment.botsDeleteFile.permissionAtom(environmentId));
  const write = useAtomCommand(serverEnvironment.botsWriteFile, { reportFailure: false });
  const remove = useAtomCommand(serverEnvironment.botsDeleteFile, { reportFailure: false });
  const [draft, setDraft] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const content = draft ?? file.data?.content ?? "";
  const limit = scope === "memory" ? 32 : 256;
  const oversized = botMarkdownBytes(content) > limit * 1024;
  const newName = name.trim();
  const duplicate =
    relativePath === null &&
    existingNames.some((entry) => entry.toLowerCase() === newName.toLowerCase());
  const invalidName =
    !newName || newName.includes("/") || (scope === "memory" && !newName.endsWith(".md"));
  const run = async <A, E>(command: () => Promise<AtomCommandResult<A, E>>) => {
    setBusy(true);
    setError(null);
    const result = await command();
    setBusy(false);
    if (result._tag === "Success") close();
    else if (!isAtomCommandInterrupted(result)) {
      setError(
        botFileErrorMessage(squashAtomCommandFailure(result), messages) ??
          gt`The bot request failed.`,
      );
    }
  };
  return (
    <View className="gap-2">
      {relativePath === null ? (
        <AppTextInput
          accessibilityLabel={gt`File name`}
          placeholder={scope === "memory" ? "preferences.md" : "notes.txt"}
          autoCapitalize="none"
          autoCorrect={false}
          editable={!busy}
          className="min-h-11 rounded-xl bg-background px-3 text-base text-foreground"
          value={name}
          onChangeText={setName}
        />
      ) : (
        <AppText selectable className="font-mono font-t3-medium">
          {relativePath}
        </AppText>
      )}
      {file.error || error ? (
        <AppText accessibilityRole="alert" className="text-danger-text">
          {error ?? botFileErrorMessage(file.failure, messages) ?? file.error}
        </AppText>
      ) : null}
      {relativePath !== null && file.data === null && !file.error ? (
        <AppText className="text-foreground-muted">{gt`Loading file…`}</AppText>
      ) : null}
      {relativePath === null || file.data !== null ? (
        <AppTextInput
          accessibilityLabel={gt`File contents`}
          multiline
          textAlignVertical="top"
          autoCapitalize="none"
          autoCorrect={false}
          className="min-h-32 max-h-72 rounded-xl bg-background px-3 py-3 font-mono text-base text-foreground"
          value={content}
          editable={canWrite && !busy}
          onChangeText={setDraft}
        />
      ) : null}
      {oversized ? (
        <AppText className="text-danger-text">{gt`Use at most ${{ limit }} KiB.`}</AppText>
      ) : null}
      {duplicate ? (
        <AppText className="text-danger-text">{gt`A file with this name already exists.`}</AppText>
      ) : null}
      <View className="flex-row flex-wrap gap-2">
        {canWrite ? (
          <Button
            label={gt`Save file`}
            tone="primary"
            disabled={
              busy ||
              oversized ||
              (relativePath === null
                ? invalidName || duplicate
                : file.data === null || content === file.data.content)
            }
            onPress={() => {
              const path = relativePath ?? (subpath ? `${subpath}/${newName}` : newName);
              void run(() =>
                write({ environmentId, input: { botId, scope, relativePath: path, content } }),
              );
            }}
          />
        ) : null}
        {canDelete && relativePath !== null ? (
          <Button
            label={gt`Delete file`}
            tone="danger"
            disabled={busy}
            onPress={() =>
              Dialog.confirm({
                title: gt`Delete this file?`,
                message: gt`This file will be permanently deleted.`,
                confirmText: gt`Delete file`,
                destructive: true,
                onConfirm: () =>
                  void run(() => remove({ environmentId, input: { botId, scope, relativePath } })),
              })
            }
          />
        ) : null}
        <Button label={gt`Close`} disabled={busy} onPress={close} />
      </View>
    </View>
  );
}
