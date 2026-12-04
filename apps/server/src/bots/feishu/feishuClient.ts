import type { FeishuDomain } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import { hashToken } from "./feishuCrypto.ts";

export class FeishuApiError extends Schema.TaggedError<FeishuApiError>()("FeishuApiError", {
  operation: Schema.Literals(["authenticate", "identify bot", "send message", "reply"]),
  code: Schema.optionalKey(Schema.Number),
  status: Schema.optionalKey(Schema.Number),
  partial: Schema.optionalKey(Schema.Boolean),
}) {
  override get message() {
    return `Feishu could not ${this.operation}${this.code !== undefined ? ` (code ${this.code})` : this.status !== undefined ? ` (HTTP ${this.status})` : ""}.`;
  }
}

type Credentials = {
  readonly domain: FeishuDomain;
  readonly appId: string;
  readonly appSecret: string;
};
type SendInput = Credentials & { readonly text: string; readonly deliveryKey?: string };
type Operation = FeishuApiError["operation"];

export class FeishuApiClient extends Context.Service<
  FeishuApiClient,
  {
    readonly getTenantAccessToken: (
      credentials: Credentials,
    ) => Effect.Effect<string, FeishuApiError>;
    readonly getBotInfo: (credentials: Credentials) => Effect.Effect<
      {
        readonly openId: string;
        readonly appName: string;
      },
      FeishuApiError
    >;
    readonly replyMessage: (
      input: SendInput & {
        readonly messageId: string;
        readonly replyInThread?: boolean;
      },
    ) => Effect.Effect<string, FeishuApiError>;
    readonly sendChatMessage: (
      input: SendInput & { readonly chatId: string },
    ) => Effect.Effect<string, FeishuApiError>;
  }
>()("t3/bots/feishu/feishuClient/FeishuApiClient") {}

const NonEmpty = Schema.String.check(Schema.isMinLength(1));
const Code = Schema.Struct({ code: Schema.Number });
const decodeCode = Schema.decodeUnknownEffect(Code);
const Token = Schema.Struct({ tenant_access_token: NonEmpty, expire: Schema.Number });
const Bot = Schema.Struct({ bot: Schema.Struct({ open_id: NonEmpty, app_name: NonEmpty }) });
const Message = Schema.Struct({ data: Schema.Struct({ message_id: NonEmpty }) });
const origins = { feishu: "https://open.feishu.cn", lark: "https://open.larksuite.com" } as const;

const encodedText = (text: string) => JSON.stringify({ text });
const credentialsKey = ({ domain, appId, appSecret }: Credentials) =>
  hashToken(JSON.stringify([domain, appId, appSecret]));
const chunkKey = (key: string, operation: Operation, offset: number) =>
  hashToken(JSON.stringify([key, operation, offset])).slice(0, 40);

const make = Effect.gen(function* () {
  const http = yield* HttpClient.HttpClient;
  const cache = new Map<string, { readonly token: string; readonly expiresAt: number }>();
  const request = Effect.fn("FeishuApiClient.request")(function* <
    S extends Schema.Decoder<unknown>,
  >(
    domain: FeishuDomain,
    path: string,
    operation: Operation,
    schema: S,
    token?: string,
    body?: Readonly<Record<string, string | boolean>>,
  ): Effect.fn.Return<S["Type"], FeishuApiError, S["DecodingServices"]> {
    const url = origins[domain] + path;
    const initial = body === undefined ? HttpClientRequest.get(url) : HttpClientRequest.post(url);
    const authorized =
      token === undefined ? initial : HttpClientRequest.bearerToken(initial, token);
    const outbound =
      body === undefined ? authorized : HttpClientRequest.bodyJsonUnsafe(authorized, body);
    const { status, json } = yield* Effect.gen(function* () {
      const response = yield* http.execute(outbound);
      const json = yield* response.json.pipe(Effect.orElseSucceed((): unknown => undefined));
      return { status: response.status, json };
    }).pipe(
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
      Effect.provideService(HttpClient.TracerPropagationEnabled, false),
      Effect.timeout("10 seconds"),
      Effect.interruptible,
      Effect.mapError(() => new FeishuApiError({ operation })),
    );
    const { code } = yield* decodeCode(json).pipe(
      Effect.mapError(() => new FeishuApiError({ operation, status })),
    );
    if (status < 200 || status >= 300 || code !== 0)
      return yield* new FeishuApiError({ operation, status, code });
    return yield* Schema.decodeUnknownEffect(schema)(json).pipe(
      Effect.mapError(() => new FeishuApiError({ operation, status })),
    );
  });

  const getTenantAccessToken = Effect.fn("FeishuApiClient.getTenantAccessToken")(function* ({
    domain,
    appId,
    appSecret,
  }: Credentials) {
    const key = credentialsKey({ domain, appId, appSecret });
    const now = yield* Clock.currentTimeMillis;
    const cached = cache.get(key);
    if (cached && cached.expiresAt > now + 300_000) return cached.token;
    const result = yield* request(
      domain,
      "/open-apis/auth/v3/tenant_access_token/internal",
      "authenticate",
      Token,
      undefined,
      { app_id: appId, app_secret: appSecret },
    );
    if (cache.size >= 128) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(key, { token: result.tenant_access_token, expiresAt: now + result.expire * 1000 });
    return result.tenant_access_token;
  });

  const getBotInfo = Effect.fn("FeishuApiClient.getBotInfo")(function* (credentials: Credentials) {
    const token = yield* getTenantAccessToken(credentials);
    const { bot } = yield* request(
      credentials.domain,
      "/open-apis/bot/v3/info",
      "identify bot",
      Bot,
      token,
    );
    return { openId: bot.open_id, appName: bot.app_name };
  });

  const send = Effect.fn("FeishuApiClient.send")(function* (
    input: SendInput,
    operation: "reply" | "send message",
    path: string,
    fields: Readonly<Record<string, string | boolean>>,
  ) {
    const token = yield* getTenantAccessToken(input);
    const chars = Array.from(input.text);
    let firstId: string | undefined;
    for (let offset = 0; offset < chars.length; offset += 4000) {
      const value = yield* request(input.domain, path, operation, Message, token, {
        ...fields,
        msg_type: "text",
        content: encodedText(chars.slice(offset, offset + 4000).join("")),
        ...(input.deliveryKey === undefined
          ? {}
          : {
              uuid: chunkKey(input.deliveryKey, operation, offset),
            }),
      }).pipe(
        Effect.mapError((error) =>
          firstId === undefined
            ? error
            : new FeishuApiError({
                operation: error.operation,
                ...(error.code === undefined ? {} : { code: error.code }),
                ...(error.status === undefined ? {} : { status: error.status }),
                partial: true,
              }),
        ),
      );
      firstId ??= value.data.message_id;
    }
    if (firstId === undefined) return yield* new FeishuApiError({ operation });
    return firstId;
  });

  return FeishuApiClient.of({
    getTenantAccessToken,
    getBotInfo,
    replyMessage: Effect.fn("FeishuApiClient.replyMessage")(function* (input) {
      return yield* send(
        input,
        "reply",
        `/open-apis/im/v1/messages/${encodeURIComponent(input.messageId)}/reply`,
        { reply_in_thread: input.replyInThread ?? false },
      );
    }),
    sendChatMessage: Effect.fn("FeishuApiClient.sendChatMessage")(function* (input) {
      return yield* send(
        input,
        "send message",
        "/open-apis/im/v1/messages?receive_id_type=chat_id",
        { receive_id: input.chatId },
      );
    }),
  });
});

export const layer = Layer.effect(FeishuApiClient, make);
