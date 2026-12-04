import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { FeishuWhoCanAskMode } from "@t3tools/contracts";

const NonEmpty = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512));
const Token = Schema.optionalKey(Schema.String);
const Challenge = Schema.Struct({
  type: Schema.Literal("url_verification"),
  challenge: NonEmpty,
  token: Token,
});
const Header = Schema.Struct({
  event_id: NonEmpty,
  event_type: NonEmpty,
  app_id: NonEmpty,
  token: Token,
});
const Envelope = Schema.Struct({
  schema: Schema.Literal("2.0"),
  header: Header,
  event: Schema.Unknown,
});
const OpenId = Schema.Struct({ open_id: Schema.optionalKey(NonEmpty) });
const Message = Schema.Struct({
  sender: Schema.Struct({
    sender_type: NonEmpty,
    sender_id: Schema.optionalKey(OpenId),
  }),
  message: Schema.Struct({
    chat_type: Schema.Literals(["p2p", "group"]),
    chat_id: NonEmpty,
    root_id: Schema.optionalKey(Schema.String),
    thread_id: Schema.optionalKey(NonEmpty),
    message_id: NonEmpty,
    message_type: NonEmpty,
    content: Schema.String,
    mentions: Schema.optionalKey(Schema.Array(Schema.Struct({ id: OpenId }))),
  }),
});
const Text = Schema.Struct({ text: Schema.String });
const Post = Schema.Struct({
  title: Schema.optionalKey(Schema.String),
  content: Schema.Array(
    Schema.Array(Schema.Struct({ tag: Schema.String, text: Schema.optionalKey(Schema.String) })),
  ),
});
const LocalizedPost = Schema.Record(Schema.String, Post);
export const Encrypted = Schema.Struct({ encrypt: Schema.String });
const decodeChallenge = Schema.decodeUnknownOption(Challenge);
const decodeEnvelope = Schema.decodeUnknownOption(Envelope);
const decodeMessage = Schema.decodeUnknownOption(Message);
const decodeText = Schema.decodeUnknownOption(Text);
const decodePost = Schema.decodeUnknownOption(Post);
const decodeLocalizedPost = Schema.decodeUnknownOption(LocalizedPost);

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const stripMentions = (text: string) => text.replace(/@_user_\d+\s?/g, "").trim();

export function messageText(type: string, body: string): string {
  if (type === "text") {
    const content = Option.getOrUndefined(decodeText(parseJson(body)));
    if (content) return stripMentions(content.text);
  }
  if (type === "post") {
    const value = parseJson(body);
    const direct = Option.getOrUndefined(decodePost(value));
    const localized = Option.getOrUndefined(decodeLocalizedPost(value));
    const post = direct ?? localized?.["zh_cn"] ?? Object.values(localized ?? {})[0];
    if (post) {
      return [
        post.title,
        ...post.content.map((line) =>
          line.map((node) => (node.tag === "at" ? "" : (node.text ?? ""))).join(""),
        ),
      ]
        .filter(Boolean)
        .map((line) => stripMentions(line ?? ""))
        .filter(Boolean)
        .join("\n");
    }
  }
  return `[Feishu ${/^[a-z_]+$/.test(type) ? type : "unsupported"} message]`;
}

export function parseEvent(value: unknown) {
  const challenge = Option.getOrUndefined(decodeChallenge(value));
  if (challenge) return { _tag: "challenge" as const, ...challenge };
  const envelope = Option.getOrUndefined(decodeEnvelope(value));
  if (!envelope) return undefined;
  const { app_id: appId, token, event_id: eventId, event_type: eventType } = envelope.header;
  if (eventType !== "im.message.receive_v1") return { _tag: "unsupported" as const, appId, token };
  const event = Option.getOrUndefined(decodeMessage(envelope.event));
  if (!event) return undefined;
  const message = event.message;
  return {
    _tag: "message" as const,
    appId,
    token,
    eventId,
    chatType: message.chat_type,
    chatId: message.chat_id,
    rootId: message.chat_type === "group" ? (message.thread_id ?? message.root_id ?? "") : "",
    messageId: message.message_id,
    senderType: event.sender.sender_type,
    senderOpenId: event.sender.sender_id?.open_id ?? null,
    mentions: message.mentions ?? [],
    text: messageText(message.message_type, message.content),
  };
}

export function isAllowedSender(
  senderOpenId: string | null,
  mode: FeishuWhoCanAskMode,
  allowedSenderOpenIds: ReadonlyArray<string>,
): boolean {
  return (
    mode === "everyone" || (senderOpenId !== null && allowedSenderOpenIds.includes(senderOpenId))
  );
}

export function shouldReceive(
  event: Extract<ReturnType<typeof parseEvent>, { readonly _tag: "message" }>,
  requireMention: boolean,
  botOpenId: string | null,
): boolean {
  return (
    event.senderType === "user" &&
    (event.chatType !== "group" ||
      !requireMention ||
      event.mentions.some(({ id }) => botOpenId === null || id.open_id === botOpenId))
  );
}
