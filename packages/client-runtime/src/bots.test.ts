import { expect, it } from "vite-plus/test";
import { botHasToolOverride, withBotToolOverride } from "./bots.ts";

it("keeps unrelated switches and clears empty or redundant Bot overrides", () => {
  const overrides = { mcpServers: { tracker: false }, skills: { Review: false } };
  expect(botHasToolOverride(overrides, "skills", "review")).toBe(true);
  expect(withBotToolOverride(overrides, "skills", "review", true, true)).toEqual({
    mcpServers: { tracker: false },
  });
  expect(withBotToolOverride({ skills: {} }, "mcpServers", "tracker", true, true)).toBeNull();
});
