import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { expect, vi } from "vite-plus/test";
import * as LinearApi from "./linearClient.ts";

const identity = {
  viewer: { id: "viewer", name: "Maya", email: "maya@example.com" },
  organization: { name: "Acme" },
};

it.effect("sends Linear API keys as-is and posts comments using GraphQL variables", () =>
  Effect.gen(function* () {
    const client = yield* LinearApi.LinearBotApiClient;
    const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
      expect(String(url)).toBe("https://api.linear.app/graphql");
      expect(init?.method).toBe("POST");
      expect(init?.redirect).toBe("error");
      expect(new Headers(init?.headers).get("authorization")).toBe("test-key");
      const body = JSON.parse(String(init?.body));
      if (body.query.includes("viewer")) return Response.json({ data: identity });
      expect(body.query).toContain("commentCreate");
      expect(body.variables).toEqual({ issueId: "issue", body: 'Done: "yes".' });
      return Response.json({
        data: {
          commentCreate: {
            success: true,
            comment: { id: "comment", url: "https://linear.app/acme/issue/ENG-17#comment" },
          },
        },
      });
    });
    yield* Effect.gen(function* () {
      expect(yield* client.testConnection("test-key")).toEqual({
        viewerId: "viewer",
        viewerName: "Maya",
        viewerEmail: "maya@example.com",
        orgName: "Acme",
      });
      expect(yield* client.createComment("test-key", "issue", 'Done: "yes".')).toEqual({
        commentId: "comment",
        url: "https://linear.app/acme/issue/ENG-17#comment",
      });
    }).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));
  }).pipe(Effect.provide(LinearApi.layer.pipe(Layer.provide(FetchHttpClient.layer)))),
);
