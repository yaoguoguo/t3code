import { useAtomValue } from "@effect/atom-react";
import type { BotFileScope, BotId, EnvironmentId } from "@t3tools/contracts";
import { botFileErrorMessage, botMarkdownBytes } from "@t3tools/client-runtime/bots";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { T, useGT, useMessages } from "gt-react";
import { CopyIcon, FileTextIcon, FolderIcon } from "lucide-react";
import { useState } from "react";

import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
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
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { botCardClass } from "./BotFields";

type Target = { environmentId: EnvironmentId; botId: BotId };

export function BotTopicMemoryCard({
  environmentId,
  botId,
  onOpen,
}: Target & { onOpen: (relativePath?: string) => void }) {
  const gt = useGT();
  const messages = useMessages();
  const topics = useEnvironmentQuery(
    serverEnvironment.botFiles({ environmentId, input: { botId, scope: "memory" } }),
    messages,
  );
  return (
    <section className={botCardClass}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">
            <T>Topic memory files</T>
          </h3>
          {topics.data ? (
            <p className="text-xs text-muted-foreground">{gt`Files: ${{ count: topics.data.entries.length }}`}</p>
          ) : null}
        </div>
        <Button variant="outline" size="sm" onClick={() => onOpen()}>
          <T>Browse topic memories</T>
        </Button>
      </div>
      {topics.error ? (
        <p role="alert" className="text-sm text-destructive-foreground">
          {botFileErrorMessage(topics.failure, messages) ?? topics.error}
        </p>
      ) : null}
      <ul className="max-h-48 divide-y overflow-y-auto">
        {topics.data?.entries.map((entry) => (
          <li key={entry.relativePath}>
            <Button
              variant="ghost"
              size="sm"
              className="max-w-full"
              onClick={() => onOpen(entry.relativePath)}
            >
              <FileTextIcon />
              <span className="truncate">{entry.name}</span>
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function BotFilesTab({
  environmentId,
  botId,
  homePath,
  initialTopic,
}: Target & {
  homePath?: string | undefined;
  initialTopic?: { relativePath?: string | undefined } | null;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const [scope, setScope] = useState<BotFileScope>(initialTopic ? "memory" : "files");
  const [subpath, setSubpath] = useState("");
  const [selection, setSelection] = useState<{ relativePath: string } | "new" | null>(
    initialTopic?.relativePath ? { relativePath: initialTopic.relativePath } : null,
  );
  const canWrite = useAtomValue(serverEnvironment.botsWriteFile.permissionAtom(environmentId));
  const list = useEnvironmentQuery(
    serverEnvironment.botFiles({ environmentId, input: { botId, scope, subpath } }),
    messages,
  );
  const path = list.data?.homePath ?? homePath;
  const inDirectory = (next: string) => {
    setSubpath(next);
    setSelection(null);
  };
  const crumbs = subpath === "" ? [] : subpath.split("/");
  return (
    <section className={botCardClass}>
      {path ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <code className="min-w-0 text-xs wrap-anywhere text-muted-foreground">{path}</code>
          <Button variant="outline" size="sm" onClick={() => copyToClipboard(path)}>
            <CopyIcon />
            {isCopied ? <T>Copied</T> : <T>Copy Home path</T>}
          </Button>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ToggleGroup
          value={[scope]}
          aria-label={gt`File scope`}
          onValueChange={([value]) => {
            if (value !== "files" && value !== "memory") return;
            setScope(value);
            inDirectory("");
          }}
        >
          <Toggle value="files">
            <T>Workspace files</T>
          </Toggle>
          <Toggle value="memory">
            <T>Topic memories</T>
          </Toggle>
        </ToggleGroup>
        {canWrite && list.data !== null ? (
          <Button size="sm" variant="outline" onClick={() => setSelection("new")}>
            <T>New file</T>
          </Button>
        ) : null}
      </div>
      <nav aria-label={gt`Folder path`} className="flex flex-wrap items-center gap-1">
        <Button size="sm" variant="ghost" onClick={() => inDirectory("")}>
          {scope}/
        </Button>
        {crumbs.map((part, index) => {
          const target = crumbs.slice(0, index + 1).join("/");
          return (
            <Button
              key={target}
              size="sm"
              variant="ghost"
              className="max-w-full"
              onClick={() => inDirectory(target)}
            >
              <span className="truncate">{part}/</span>
            </Button>
          );
        })}
        <Button size="sm" variant="ghost" onClick={list.refresh}>
          <T>Refresh</T>
        </Button>
      </nav>
      {list.error ? (
        <p role="alert" className="text-sm text-destructive-foreground">
          {botFileErrorMessage(list.failure, messages) ?? list.error}
        </p>
      ) : null}
      {list.data === null && !list.error ? (
        <p role="status" className="text-sm text-muted-foreground">
          <T>Loading files…</T>
        </p>
      ) : null}
      {list.data?.entries.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>
              <T>No files here</T>
            </EmptyTitle>
            <EmptyDescription>
              {scope === "memory" ? (
                <T>Keep detailed notes in topic Markdown files.</T>
              ) : (
                <T>This folder is empty.</T>
              )}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : null}
      {list.data && list.data.entries.length > 0 ? (
        <ul className="max-h-72 divide-y overflow-y-auto">
          {list.data.entries.map((entry) => (
            <li key={entry.relativePath}>
              <Button
                size="sm"
                variant={
                  selection !== "new" && selection?.relativePath === entry.relativePath
                    ? "secondary"
                    : "ghost"
                }
                className="max-w-full"
                onClick={() =>
                  entry.isDirectory
                    ? inDirectory(entry.relativePath)
                    : setSelection({ relativePath: entry.relativePath })
                }
              >
                {entry.isDirectory ? <FolderIcon /> : <FileTextIcon />}
                <span className="truncate">{entry.name}</span>
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {selection !== null ? (
        <BotFileEditor
          key={JSON.stringify([scope, subpath, selection])}
          environmentId={environmentId}
          botId={botId}
          scope={scope}
          subpath={subpath}
          relativePath={selection === "new" ? null : selection.relativePath}
          existingNames={list.data?.entries.map((entry) => entry.name) ?? []}
          onClose={() => setSelection(null)}
        />
      ) : null}
    </section>
  );
}

function BotFileEditor({
  environmentId,
  botId,
  scope,
  subpath,
  relativePath,
  existingNames,
  onClose,
}: Target & {
  scope: BotFileScope;
  subpath: string;
  relativePath: string | null;
  existingNames: ReadonlyArray<string>;
  onClose: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const file = useEnvironmentQuery(
    relativePath === null
      ? null
      : serverEnvironment.botFile({ environmentId, input: { botId, scope, relativePath } }),
    messages,
  );
  const canWrite = useAtomValue(serverEnvironment.botsWriteFile.permissionAtom(environmentId));
  const canDelete = useAtomValue(serverEnvironment.botsDeleteFile.permissionAtom(environmentId));
  const write = useAtomCommand(serverEnvironment.botsWriteFile, { reportFailure: false });
  const remove = useAtomCommand(serverEnvironment.botsDeleteFile, { reportFailure: false });
  const [draft, setDraft] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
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
    if (result._tag === "Success") onClose();
    else if (!isAtomCommandInterrupted(result)) {
      setError(
        botFileErrorMessage(squashAtomCommandFailure(result), messages) ??
          gt`The bot request failed.`,
      );
    }
  };
  return (
    <div className="space-y-3 border-t pt-3">
      {relativePath === null ? (
        <Input
          aria-label={gt`File name`}
          placeholder={scope === "memory" ? "preferences.md" : "notes.txt"}
          value={name}
          onChange={(event) => setName(event.target.value)}
          disabled={busy}
        />
      ) : (
        <h3 className="font-mono text-sm wrap-anywhere">{relativePath}</h3>
      )}
      {file.error || error ? (
        <p role="alert" className="text-sm text-destructive-foreground">
          {error ?? botFileErrorMessage(file.failure, messages) ?? file.error}
        </p>
      ) : null}
      {relativePath !== null && file.data === null && !file.error ? (
        <p role="status" className="text-sm text-muted-foreground">
          <T>Loading file…</T>
        </p>
      ) : null}
      {relativePath === null || file.data !== null ? (
        <Textarea
          aria-label={gt`File contents`}
          rows={6}
          value={content}
          readOnly={!canWrite || busy}
          onChange={(event) => setDraft(event.target.value)}
        />
      ) : null}
      {oversized ? (
        <p
          role="alert"
          className="text-sm text-destructive-foreground"
        >{gt`Use at most ${{ limit }} KiB.`}</p>
      ) : null}
      {duplicate ? (
        <p role="alert" className="text-sm text-destructive-foreground">
          <T>A file with this name already exists.</T>
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {canWrite ? (
          <Button
            size="sm"
            disabled={
              busy ||
              oversized ||
              (relativePath === null
                ? invalidName || duplicate
                : file.data === null || content === file.data.content)
            }
            onClick={() => {
              const path = relativePath ?? (subpath ? `${subpath}/${newName}` : newName);
              void run(() =>
                write({ environmentId, input: { botId, scope, relativePath: path, content } }),
              );
            }}
          >
            <T>Save file</T>
          </Button>
        ) : null}
        {canDelete && relativePath !== null ? (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirm(true)}>
            <T>Delete file</T>
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" disabled={busy} onClick={onClose}>
          <T>Close</T>
        </Button>
      </div>
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <T>Delete this file?</T>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <T>This file will be permanently deleted.</T>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button
              variant="destructive"
              disabled={!canDelete || busy}
              onClick={() => {
                setConfirm(false);
                if (relativePath !== null)
                  void run(() => remove({ environmentId, input: { botId, scope, relativePath } }));
              }}
            >
              <T>Delete file</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </div>
  );
}
