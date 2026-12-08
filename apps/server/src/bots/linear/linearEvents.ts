import type { BotLinearConfig, LinearWhoCanAskMode } from "@t3tools/contracts";
import { parseMarkdownWithMath } from "@t3tools/shared/markdownMath";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const Text = Schema.optional(Schema.NullOr(Schema.String));
const Actor = Schema.Struct({ id: Text, name: Text, email: Text });
const Label = Schema.Struct({ id: Text, name: Text });
const Labels = Schema.Array(Schema.Union([Schema.String, Label]));
const Issue = Schema.Struct({
  id: Text,
  identifier: Text,
  title: Text,
  description: Text,
  url: Text,
  team: Schema.optional(Schema.NullOr(Schema.Struct({ key: Text }))),
  labels: Schema.optional(Schema.NullOr(Labels)),
  labelIds: Schema.optional(Schema.Array(Schema.String)),
  assigneeId: Text,
  stateId: Text,
});
const Event = Schema.Struct({
  type: Schema.String,
  action: Schema.String,
  data: Schema.Struct({
    ...Issue.fields,
    body: Text,
    issueId: Text,
    issue: Schema.optional(Schema.NullOr(Issue)),
  }),
  updatedFrom: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        labels: Schema.optional(Schema.NullOr(Labels)),
        labelIds: Schema.optional(Schema.NullOr(Schema.Array(Schema.String))),
        assigneeId: Text,
        stateId: Text,
      }),
    ),
  ),
  actor: Schema.optional(Schema.NullOr(Actor)),
  url: Text,
  webhookTimestamp: Schema.optional(Schema.Number),
});
type LinearEvent = typeof Event.Type;
const decodeEvent = Schema.decodeUnknownOption(Event);
export const parseEvent = (payload: unknown) => Option.getOrUndefined(decodeEvent(payload));
export const parseBody = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

export type TriggerKind = "mention" | "label" | "issue_created" | "assigned" | "state_changed";
type Triggers = Pick<
  BotLinearConfig,
  | "triggerMention"
  | "mentionHandle"
  | "triggerLabel"
  | "triggerOnIssueCreated"
  | "triggerOnAssigned"
  | "triggerOnStateChanged"
>;

function hasMention(body: string, handles: ReadonlyArray<string>) {
  if (!body.includes("@")) return false;
  const escaped = handles
    .map((handle) => handle.trim().replace(/^@/, ""))
    .filter(Boolean)
    .map((handle) => handle.replace(/[.*+?^$\x7B\x7D()|[\]\\]/g, "\\$&"));
  if (escaped.length === 0) return false;
  const pattern = new RegExp(
    "(?:^|[^\\p{L}\\p{N}_.@+-])@(?:" +
      escaped.join("|") +
      ")(?![\\p{L}\\p{N}_@+-]|\\.[\\p{L}\\p{N}_])",
    "iu",
  );
  const tree = parseMarkdownWithMath(body);
  function visit(node: (typeof tree.children)[number] | typeof tree): boolean {
    if (node.type === "text") return pattern.test(node.value);
    return "children" in node && node.children.some(visit);
  }
  return visit(tree);
}

const named = (value: string | null | undefined) => value?.trim().toLowerCase();
const labelName = (label: (typeof Labels.Type)[number]) =>
  named(typeof label === "string" ? label : label.name);

export function triggerFor(
  event: LinearEvent,
  settings: Triggers,
  botName: string,
): TriggerKind | undefined {
  const { action, type, data, updatedFrom } = event;
  if (type === "Comment") {
    if (
      action === "create" &&
      settings.triggerMention &&
      data.body &&
      hasMention(data.body, [settings.mentionHandle, botName])
    )
      return "mention";
    return;
  }
  if (type !== "Issue" || (action !== "create" && action !== "update")) return;
  const triggerLabel = named(settings.triggerLabel);
  const label = triggerLabel && data.labels?.find((label) => labelName(label) === triggerLabel);
  if (
    label &&
    (action === "create" ||
      ((updatedFrom?.labels !== undefined || updatedFrom?.labelIds !== undefined) &&
        !updatedFrom.labels?.some(
          (old) =>
            labelName(old) === triggerLabel ||
            (typeof old === "object" &&
              typeof label === "object" &&
              old.id != null &&
              old.id === label.id),
        ) &&
        !updatedFrom.labelIds?.includes(typeof label === "string" ? label : (label.id ?? ""))))
  )
    return "label";
  if (action === "create") return settings.triggerOnIssueCreated ? "issue_created" : undefined;
  if (
    settings.triggerOnAssigned &&
    updatedFrom?.assigneeId !== undefined &&
    (data.assigneeId ?? null) !== updatedFrom.assigneeId
  )
    return "assigned";
  if (
    settings.triggerOnStateChanged &&
    updatedFrom?.stateId !== undefined &&
    (data.stateId ?? null) !== updatedFrom.stateId
  )
    return "state_changed";
}

export function matchesTeam(key: string | null, allowed: ReadonlyArray<string>) {
  return (
    allowed.length === 0 || (key !== null && allowed.some((value) => named(value) === named(key)))
  );
}

export function isAllowedActor(
  actor: typeof Actor.Type | null | undefined,
  mode: LinearWhoCanAskMode,
  allowed: ReadonlyArray<string>,
) {
  if (mode === "everyone") return true;
  return (
    actor != null &&
    allowed.some((value) => [named(actor.id), named(actor.email)].includes(named(value)))
  );
}

export function linearIssueUrl(value: string | null | undefined) {
  if (!value) return null;
  const url = URL.parse(value);
  if (!url || url.origin !== "https://linear.app" || url.username || url.password) return null;
  url.hash = "";
  url.search = "";
  return url.href;
}

export function issueFromEvent(event: LinearEvent) {
  const issue = event.type === "Comment" ? event.data.issue : event.data;
  const id = (event.type === "Comment" ? (event.data.issueId ?? issue?.id) : issue?.id)?.trim();
  if (!id) return;
  const url = linearIssueUrl(issue?.url ?? event.url);
  const identifier =
    issue?.identifier?.trim() || url?.match(/\/issue\/([A-Z0-9_-]+)(?:\/|$)/i)?.[1] || null;
  return {
    id,
    identifier,
    title: issue?.title?.trim() || null,
    description: issue?.description ?? null,
    url,
    teamKey: issue?.team?.key ?? identifier?.match(/^(.+)-\d+$/)?.[1] ?? null,
  };
}
