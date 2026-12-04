import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as TestClock from "effect/testing/TestClock";
import { expect, vi } from "vite-plus/test";
import * as FeishuApi from "./feishuClient.ts";

it.effect("caches tenant tokens within a region and replies in Unicode-safe chunks", () =>
  Effect.gen(function* () {
    const auth: string[] = [];
    const chunks: Array<{ readonly content: string; readonly uuid: string }> = [];
    const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
      const { hostname, pathname } = new URL(String(url));
      expect(hostname).toBe("open.larksuite.com");
      expect(init?.redirect).toBe("error");
      if (pathname === "/open-apis/auth/v3/tenant_access_token/internal") {
        expect(JSON.parse(String(init?.body))).toEqual({ app_id: "app", app_secret: "secret" });
        auth.push(pathname);
        return Response.json({ code: 0, tenant_access_token: "tenant-token", expire: 1200 });
      }
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer tenant-token");
      if (pathname === "/open-apis/bot/v3/info") {
        return Response.json({ code: 0, bot: { open_id: "bot-open", app_name: "Test Bot" } });
      }
      expect(pathname).toBe("/open-apis/im/v1/messages/inbound/reply");
      const body = JSON.parse(String(init?.body));
      expect(body).toMatchObject({ msg_type: "text", reply_in_thread: true });
      chunks.push({ content: JSON.parse(body.content).text, uuid: body.uuid });
      return Response.json({ code: 0, data: { message_id: `chunk-${chunks.length}` } });
    });
    const client = yield* FeishuApi.FeishuApiClient;
    yield* Effect.gen(function* () {
      const credentials = { domain: "lark", appId: "app", appSecret: "secret" } as const;
      expect(yield* client.getBotInfo(credentials)).toEqual({
        openId: "bot-open",
        appName: "Test Bot",
      });
      const first = "x".repeat(3999) + "🎉";
      expect(
        yield* client.replyMessage({
          ...credentials,
          messageId: "inbound",
          replyInThread: true,
          text: first + "end",
          deliveryKey: "event-id",
        }),
      ).toBe("chunk-1");
      expect(chunks.map(({ content }) => content)).toEqual([first, "end"]);
      expect(new Set(chunks.map(({ uuid }) => uuid)).size).toBe(2);
      expect(auth).toHaveLength(1);
      yield* TestClock.adjust("15 minutes");
      yield* client.getBotInfo(credentials);
      expect(auth).toHaveLength(2);
    }).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));
  }).pipe(Effect.provide(FeishuApi.layer.pipe(Layer.provide(FetchHttpClient.layer)))),
);
