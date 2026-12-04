import { createFileRoute } from "@tanstack/react-router";

import { BotsPage } from "../components/bots/BotsPage";

const tabs = ["chats", "items", "identity", "files", "automations", "settings"] as const;
export type BotWorkspaceTab = (typeof tabs)[number];

export interface BotsSearch {
  env?: string | undefined;
  bot?: string | undefined;
  archived?: boolean | undefined;
  tab?: BotWorkspaceTab | undefined;
}

const entityParam = (value: unknown) =>
  typeof value === "string" && value.length <= 200 && value.trim() ? value : undefined;

export const Route = createFileRoute("/_chat/bots")({
  validateSearch: (raw: Record<string, unknown>): BotsSearch => ({
    env: entityParam(raw.env),
    bot: entityParam(raw.bot),
    archived: typeof raw.archived === "boolean" ? raw.archived : undefined,
    tab: tabs.find((tab) => tab === raw.tab),
  }),
  component: BotsPage,
});
