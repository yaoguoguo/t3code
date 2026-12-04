import { useAtomValue } from "@effect/atom-react";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { BOT_MARKDOWN_LIMIT, botMarkdownBytes } from "@t3tools/client-runtime/bots";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ProjectIconOverride, ProjectId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { T, useGT, useMessages } from "gt-react";
import { useRef, useState } from "react";
import { create } from "zustand";

import {
  useConnectedEnvironmentIds,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "~/state/environments";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel } from "../ui/collapsible";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { ProjectIconPickerDialog } from "../settings/ProjectIconPickerDialog";
import { BotAvatar } from "./BotAvatar";
import {
  BotDefaultsFields,
  BotDisclosure,
  BotSelect,
  MarkdownField,
  type BotDefaults,
} from "./BotFields";
import { useOpenBotChat } from "./useOpenBotChat";

interface CreateBotRequest {
  environmentId?: EnvironmentId | undefined;
  defaultProjectId?: ProjectId | undefined;
}

const useCreateRequest = create<{ request: CreateBotRequest | null }>(() => ({ request: null }));
export function openCreateBotDialog(request: CreateBotRequest = {}) {
  useCreateRequest.setState({ request });
}

const createTargetsAtom = Atom.family((key: string) => {
  const targets = (JSON.parse(key) as EnvironmentId[]).map((id) => ({
    id,
    permission: serverEnvironment.botsUpsert.permissionAtom(id),
  }));
  return Atom.make((get) =>
    targets.filter(({ permission }) => get(permission)).map(({ id }) => id),
  );
});
const noBotPermission = Atom.make(false);

export function useBotCreateTargets() {
  const connected = useConnectedEnvironmentIds();
  return useAtomValue(createTargetsAtom(JSON.stringify(connected)));
}

export function CreateBotDialogHost() {
  const request = useCreateRequest((state) => state.request);
  return request ? <CreateBotDialog request={request} /> : null;
}

function CreateBotDialog({ request }: { request: CreateBotRequest }) {
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  const { environments } = useEnvironments();
  const primary = usePrimaryEnvironmentId();
  const targets = useBotCreateTargets();
  const [selected, setSelected] = useState(request.environmentId ?? primary);
  const environmentId = selected !== null && targets.includes(selected) ? selected : targets[0];
  const canOpen = useAtomValue(
    environmentId === undefined
      ? noBotPermission
      : serverEnvironment.botsOpenPrimaryThread.permissionAtom(environmentId),
  );
  const save = useAtomCommand(serverEnvironment.botsUpsert, { reportFailure: false });
  const openChat = useOpenBotChat();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const nameRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [icon, setIcon] = useState<ProjectIconOverride | null>(null);
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [soul, setSoul] = useState("");
  const [memory, setMemory] = useState("");
  const [defaults, setDefaults] = useState<{
    environmentId: EnvironmentId;
    fields: BotDefaults;
  } | null>(() =>
    request.environmentId !== undefined && request.defaultProjectId !== undefined
      ? {
          environmentId: request.environmentId,
          fields: { defaultProjectId: request.defaultProjectId },
        }
      : null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fields = defaults?.environmentId === environmentId ? (defaults?.fields ?? {}) : {};
  const disabled =
    busy ||
    !name.trim() ||
    environmentId === undefined ||
    botMarkdownBytes(soul) > BOT_MARKDOWN_LIMIT ||
    botMarkdownBytes(memory) > BOT_MARKDOWN_LIMIT;
  const close = () => useCreateRequest.setState({ request: null });
  const templates = [
    { label: gt`Blank`, name: "", soul: "" },
    {
      label: gt`Code reviewer`,
      name: gt`Code reviewer`,
      soul: "Review changes for correctness and regressions. Lead with actionable findings and reference the relevant files and lines.",
    },
    {
      label: gt`Research`,
      name: gt`Research`,
      soul: "Investigate questions with reliable sources. Summarize what you found, cite evidence, and call out what is still uncertain.",
    },
    {
      label: gt`Release & ops`,
      name: gt`Release & ops`,
      soul: "Prepare release notes and check deployment readiness. Flag risks and ask before making changes to production.",
    },
  ];
  const submit = async (launch: boolean) => {
    if (disabled || environmentId === undefined || (launch && !canOpen)) return;
    setBusy(true);
    setError(null);
    const result = await save({
      environmentId,
      input: { ...fields, name: name.trim(), icon, soulMarkdown: soul, memoryMarkdown: memory },
    });
    if (result._tag !== "Success") {
      setBusy(false);
      if (!isAtomCommandInterrupted(result)) {
        setError(
          errorDisplayMessage(squashAtomCommandFailure(result), messages) ??
            gt`The bot request failed.`,
        );
      }
      return;
    }
    const bot = result.value.bot;
    if (launch) {
      if (!(await openChat(environmentId, bot.id))) {
        await navigate({
          to: "/bots",
          search: { env: environmentId, bot: bot.id, archived: false },
        });
      }
    } else if (pathname === "/bots") {
      await navigate({ to: "/bots", search: { env: environmentId, bot: bot.id, archived: false } });
    }
    close();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogPopup
        initialFocus={(type) => (type === "touch" ? true : nameRef.current)}
        showCloseButton={!busy}
      >
        <DialogHeader>
          <DialogTitle>
            <T>New bot</T>
          </DialogTitle>
          <DialogDescription>
            <T>Give your bot a role. You can change its instructions and defaults later.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {targets.length > 1 && environmentId !== undefined ? (
            <BotSelect
              label={gt`Environment`}
              value={environmentId}
              disabled={busy}
              options={targets.map((id) => ({
                value: id,
                label: environments.find((entry) => entry.environmentId === id)?.label ?? id,
              }))}
              onChange={(id) => {
                setSelected(id);
                setDefaults(null);
              }}
            />
          ) : null}
          <div className="space-y-2">
            <p className="text-sm font-medium">
              <T>Starter templates</T>
            </p>
            <div role="group" aria-label={gt`Starter templates`} className="flex flex-wrap gap-1.5">
              {templates.map((template) => (
                <Button
                  key={template.label}
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    setName(template.name);
                    setSoul(template.soul);
                    nameRef.current?.focus();
                  }}
                >
                  {template.label}
                </Button>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <Button
              size="icon-xl"
              variant="outline"
              aria-label={gt`Change icon`}
              aria-haspopup="dialog"
              disabled={busy}
              onClick={() => setIconPickerOpen(true)}
            >
              <BotAvatar icon={icon} size="md" />
            </Button>
            <label className="block min-w-36 flex-1 space-y-1.5 text-sm font-medium">
              <span className="block">
                <T>Bot name</T>
              </span>
              <Input
                ref={nameRef}
                value={name}
                maxLength={120}
                disabled={busy}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            {icon !== null ? (
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => setIcon(null)}>
                <T>Reset icon</T>
              </Button>
            ) : null}
          </div>
          <ProjectIconPickerDialog
            title={gt`Choose bot icon`}
            projectName={name}
            current={icon}
            open={iconPickerOpen}
            onOpenChange={setIconPickerOpen}
            onSelect={setIcon}
          />
          <MarkdownField
            name={gt`Role & instructions (SOUL.md)`}
            value={soul}
            readOnly={busy}
            onChange={setSoul}
          />
          {environmentId !== undefined ? (
            <div className="border-t pt-2">
              <Collapsible>
                <BotDisclosure>
                  <T>Defaults &amp; initial memory</T>
                </BotDisclosure>
                <CollapsiblePanel animate={false}>
                  <div className="space-y-4 pt-2">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <BotDefaultsFields
                        environmentId={environmentId}
                        value={fields}
                        disabled={busy}
                        update={(patch) =>
                          setDefaults({ environmentId, fields: { ...fields, ...patch } })
                        }
                      />
                    </div>
                    <MarkdownField
                      name="MEMORY.md"
                      value={memory}
                      readOnly={busy}
                      onChange={setMemory}
                    />
                  </div>
                </CollapsiblePanel>
              </Collapsible>
            </div>
          ) : (
            <p role="status" className="text-sm text-muted-foreground">
              <T>No connected environment can create bots.</T>
            </p>
          )}
          {error ? (
            <p role="alert" className="text-sm text-destructive-foreground">
              {error}
            </p>
          ) : null}
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" disabled={busy} onClick={close}>
            <T>Cancel</T>
          </Button>
          <Button variant="outline" disabled={disabled} onClick={() => void submit(false)}>
            <T>Create</T>
          </Button>
          <Button disabled={disabled || !canOpen} onClick={() => void submit(true)}>
            <T>Create &amp; open chat</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
