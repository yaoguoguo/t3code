import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import {
  botItemSnoozeLabels,
  botItemSnoozeUntil,
  botTrackedItemActorLabels,
  botTrackedItemEventLabels,
  botTrackedItemEventText,
  botTrackedItemExternalUrl,
  botTrackedItemFilterLabels,
  botTrackedItemFilters,
  botTrackedItemStatusLabels,
  matchesBotTrackedItemFilter,
  type BotTrackedItemFilter,
} from "@t3tools/client-runtime/bots";
import {
  ThreadId,
  type BotId,
  type BotTrackedItemSummary,
  type EnvironmentId,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { useClientSettings } from "~/hooks/useSettings";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { formatDateTimeTimestamp } from "~/timestampFormat";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Textarea } from "../ui/textarea";
import { BotSelect, botCardClass } from "./BotFields";

type Target = { environmentId: EnvironmentId; botId: BotId; archived: boolean };

export function BotTrackedItems({ environmentId, botId, archived }: Target) {
  const gt = useGT();
  const messages = useMessages();
  const target = { environmentId, input: { botId, includeClosed: true } };
  const query = useEnvironmentQuery(serverEnvironment.botTrackedItems(target), messages);
  const canCreate = useAtomValue(
    serverEnvironment.botsCreateTrackedItem.permissionAtom(environmentId),
  );
  const [filter, setFilter] = useState<BotTrackedItemFilter>("all");
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const items = query.data?.items ?? [];
  const visible = items.filter((item) => matchesBotTrackedItemFilter(item, filter));
  const props = { environmentId, botId, archived };

  return (
    <section className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{gt`Tracked items`}</h3>
        {canCreate && !creating ? (
          <Button size="sm" variant="outline" onClick={() => setCreating(true)}>
            <PlusIcon /> {gt`New item`}
          </Button>
        ) : null}
      </div>
      {canCreate && creating ? (
        <ItemCreator
          {...props}
          onCancel={() => setCreating(false)}
          onCreate={(id) => {
            setCreating(false);
            setFilter("all");
            setSelected(id);
          }}
        />
      ) : null}
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={gt`Filter tracked items`}>
        {botTrackedItemFilters.map((value) => (
          <Button
            key={value}
            size="sm-pill"
            variant={value === filter ? "secondary" : "outline"}
            aria-pressed={filter === value}
            onClick={() => setFilter(value)}
          >
            {messages(botTrackedItemFilterLabels[value])}
            <span className="tabular-nums text-muted-foreground">
              {items.filter((item) => matchesBotTrackedItemFilter(item, value)).length}
            </span>
          </Button>
        ))}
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
        <p role="status" className="text-sm text-muted-foreground">{gt`Loading tracked items…`}</p>
      ) : null}
      {query.data !== null && visible.length === 0 ? (
        <p className="rounded-lg border border-dashed px-3 py-4 text-sm text-muted-foreground">
          {items.length === 0 ? gt`No tracked items yet.` : gt`No items in this view.`}
        </p>
      ) : null}
      <ul className="space-y-2">
        {visible.map((item) => (
          <li key={item.id} className="min-w-0 rounded-lg border bg-card/50">
            <button
              type="button"
              aria-expanded={selected === item.id}
              className="flex min-h-11 w-full flex-wrap items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-accent/50 focus-visible:outline-ring"
              onClick={() => setSelected(selected === item.id ? null : item.id)}
            >
              {selected === item.id ? (
                <ChevronDownIcon className="size-4 shrink-0" />
              ) : (
                <ChevronRightIcon className="size-4 shrink-0" />
              )}
              <span className="font-mono text-xs text-muted-foreground">{`#${item.number}`}</span>
              <span className="min-w-0 flex-1 basis-32 font-medium wrap-anywhere">
                {item.title}
              </span>
              <Badge variant="outline">{messages(botTrackedItemStatusLabels[item.status])}</Badge>
              {item.isSnoozed ? <Badge variant="secondary">{gt`Snoozed`}</Badge> : null}
              {item.isStale ? <Badge variant="secondary">{gt`Stale`}</Badge> : null}
              {item.closedAt !== null ? <Badge variant="secondary">{gt`Closed`}</Badge> : null}
            </button>
            {selected === item.id ? <ItemTimeline {...props} item={item} /> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

function ItemCreator({
  environmentId,
  botId,
  onCancel,
  onCreate,
}: Target & {
  onCancel: () => void;
  onCreate: (id: string) => void;
}) {
  const gt = useGT();
  const create = useAtomCommand(serverEnvironment.botsCreateTrackedItem);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [pending, setPending] = useState(false);
  async function submit() {
    if (pending || !title.trim()) return;
    setPending(true);
    const result = await create({ environmentId, input: { botId, title: title.trim(), body } });
    setPending(false);
    if (result._tag === "Success") onCreate(result.value.item.id);
  }
  return (
    <form
      className={botCardClass}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <Input
        aria-label={gt`Item title`}
        placeholder={gt`Item title`}
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        maxLength={240}
        disabled={pending}
      />
      <Textarea
        aria-label={gt`Item details`}
        placeholder={gt`Item details`}
        value={body}
        onChange={(event) => setBody(event.target.value)}
        maxLength={32_768}
        disabled={pending}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          type="submit"
          disabled={pending || !title.trim()}
        >{gt`Create item`}</Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={pending}
          onClick={onCancel}
        >{gt`Cancel`}</Button>
      </div>
    </form>
  );
}

function ItemTimeline({
  environmentId,
  botId,
  archived,
  item,
}: Target & { item: BotTrackedItemSummary }) {
  const gt = useGT();
  const messages = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const target = { environmentId, input: { botId, itemId: item.id } };
  const query = useEnvironmentQuery(serverEnvironment.botTrackedItemDetail(target), messages);
  const canUpdate = useAtomValue(
    serverEnvironment.botsUpdateTrackedItem.permissionAtom(environmentId),
  );
  const canComment = useAtomValue(
    serverEnvironment.botsCommentTrackedItem.permissionAtom(environmentId),
  );
  const canSnooze = useAtomValue(
    serverEnvironment.botsSnoozeTrackedItem.permissionAtom(environmentId),
  );
  const canClose = useAtomValue(
    serverEnvironment.botsCloseTrackedItem.permissionAtom(environmentId),
  );
  const update = useAtomCommand(serverEnvironment.botsUpdateTrackedItem);
  const comment = useAtomCommand(serverEnvironment.botsCommentTrackedItem);
  const snooze = useAtomCommand(serverEnvironment.botsSnoozeTrackedItem);
  const close = useAtomCommand(serverEnvironment.botsCloseTrackedItem);
  const [body, setBody] = useState("");
  const [wake, setWake] = useState(true);
  const [pending, setPending] = useState(false);
  const wakeBot = wake && !archived;
  const current = query.data?.item ?? item;
  const closed = current.closedAt !== null;
  const formatDate = (timestamp: string) => formatDateTimeTimestamp(timestamp, timestampFormat);
  async function perform(command: () => Promise<unknown>) {
    if (pending) return;
    setPending(true);
    await command();
    setPending(false);
  }
  return (
    <div className="min-w-0 space-y-3 border-t px-3 py-3 text-sm">
      {current.body ? <p className="whitespace-pre-wrap wrap-anywhere">{current.body}</p> : null}
      {current.sourceThreadId !== null || current.links.length > 0 ? (
        <ul className="flex flex-wrap gap-x-4 gap-y-1">
          {current.sourceThreadId !== null ? (
            <li>
              <Link
                className="underline underline-offset-2"
                to="/$environmentId/$threadId"
                params={{ environmentId, threadId: current.sourceThreadId }}
              >{gt`Source thread`}</Link>
            </li>
          ) : null}
          {current.links.map((link) => {
            const url = link.kind === "thread" ? null : botTrackedItemExternalUrl(link.ref);
            const label = link.label ?? link.ref;
            return (
              <li key={link.id} className="min-w-0 wrap-anywhere">
                {link.kind === "thread" ? (
                  <Link
                    className="underline underline-offset-2"
                    to="/$environmentId/$threadId"
                    params={{ environmentId, threadId: ThreadId.make(link.ref) }}
                  >
                    {label}
                  </Link>
                ) : url !== null ? (
                  <a
                    className="underline underline-offset-2"
                    href={url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {label}
                  </a>
                ) : (
                  <span className="text-muted-foreground">{label}</span>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
      <div className="flex flex-wrap items-end gap-2">
        {canUpdate && !closed ? (
          <BotSelect
            label={gt`Status`}
            value={current.status}
            disabled={pending}
            options={botTrackedItemFilters.flatMap((status) =>
              status === "all" || status === "attention"
                ? []
                : [{ value: status, label: messages(botTrackedItemStatusLabels[status]) }],
            )}
            onChange={(status) =>
              void perform(() => update({ ...target, input: { ...target.input, status } }))
            }
          />
        ) : null}
        {canSnooze && !closed ? (
          current.isSnoozed ? (
            <Button
              variant="outline"
              disabled={pending}
              onClick={() =>
                void perform(() =>
                  snooze({ ...target, input: { ...target.input, snoozedUntil: null } }),
                )
              }
            >{gt`Unsnooze`}</Button>
          ) : (
            <Menu>
              <MenuTrigger
                render={<Button variant="outline" disabled={pending} />}
              >{gt`Snooze`}</MenuTrigger>
              <MenuPopup align="start">
                {(Object.keys(botItemSnoozeLabels) as (keyof typeof botItemSnoozeLabels)[]).map(
                  (duration) => (
                    <MenuItem
                      key={duration}
                      onClick={() =>
                        void perform(() =>
                          snooze({
                            ...target,
                            input: {
                              ...target.input,
                              snoozedUntil: botItemSnoozeUntil(duration, Date.now()),
                            },
                          }),
                        )
                      }
                    >
                      {messages(botItemSnoozeLabels[duration])}
                    </MenuItem>
                  ),
                )}
              </MenuPopup>
            </Menu>
          )
        ) : null}
        {canClose ? (
          <Button
            variant="outline"
            disabled={pending}
            onClick={() =>
              void perform(() => close({ ...target, input: { ...target.input, closed: !closed } }))
            }
          >
            {closed ? gt`Reopen item` : gt`Close item`}
          </Button>
        ) : null}
      </div>
      <h4 className="font-medium">{gt`Collaboration timeline`}</h4>
      {query.error ? (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-destructive-foreground">
            {query.error}
          </p>
          <Button size="sm" variant="outline" onClick={query.refresh}>{gt`Retry`}</Button>
        </div>
      ) : null}
      {query.data === null && !query.error ? (
        <p role="status" className="text-muted-foreground">{gt`Loading timeline…`}</p>
      ) : null}
      <ol className="divide-y border-y">
        {query.data?.events.map((event) => {
          const text = botTrackedItemEventText(event, messages, formatDate);
          return (
            <li key={event.id} className="space-y-1 py-2">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-xs text-muted-foreground">
                <strong className="text-foreground">
                  {messages(botTrackedItemActorLabels[event.actor])}
                </strong>
                {event.kind === "snoozed" && event.body === "" ? null : (
                  <span>{messages(botTrackedItemEventLabels[event.kind])}</span>
                )}
                <time dateTime={event.createdAt} className="ml-auto">
                  {formatDate(event.createdAt)}
                </time>
              </div>
              {text ? <p className="whitespace-pre-wrap wrap-anywhere">{text}</p> : null}
            </li>
          );
        })}
      </ol>
      {canComment ? (
        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!body.trim()) return;
            void perform(async () => {
              const result = await comment({
                ...target,
                input: { ...target.input, body: body.trim(), wakeBot },
              });
              if (result._tag === "Success") setBody("");
            });
          }}
        >
          <Textarea
            aria-label={gt`Owner reply`}
            placeholder={gt`Write a decision or reply…`}
            value={body}
            onChange={(event) => setBody(event.target.value)}
            maxLength={8000}
            disabled={pending}
          />
          <div className="flex flex-wrap items-center gap-3">
            <Button size="sm" type="submit" disabled={pending || !body.trim()}>
              {wakeBot ? gt`Reply & wake bot` : gt`Post reply`}
            </Button>
            {!archived ? (
              <label className="flex items-center gap-2">
                <Checkbox checked={wake} disabled={pending} onCheckedChange={setWake} />
                {gt`Wake bot`}
              </label>
            ) : null}
          </div>
        </form>
      ) : null}
    </div>
  );
}
