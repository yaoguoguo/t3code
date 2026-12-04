import { createMemoryHistory } from "@tanstack/react-router";
import {
  BotId,
  MessageId,
  WS_METHODS,
  type BotDetail,
  type BotSubscribeEvent,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as DateTime from "effect/DateTime";
import * as Stream from "effect/Stream";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { AppRoot } from "~/AppRoot";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  answerRpc,
  dispatchedCommands,
  installFakeEnvironment,
  PROJECT_ID,
  threadWithHistory,
  type FakeDriver,
} from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";

vi.mock(
  "../../../../../packages/client-runtime/src/connection/driver.ts",
  async (importOriginal) => {
    const [actual, { fakeDriver }, Layer] = await Promise.all([
      importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
      import("../../../test/fakeEnvironment"),
      import("effect/Layer"),
    ]);
    return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
  },
);

it("renames and regenerates Bot conversations from the sidebar and chat header", async () => {
  await page.viewport(1400, 900);
  const id = BotId.make("bot");
  const date = "2026-06-01T00:00:00.000Z";
  const feishuThread = {
    ...threadWithHistory("legacy-feishu-title", 0),
    botId: id,
    title: "Research",
    latestVisibleMessage: {
      id: MessageId.make("legacy-feishu-visible-message"),
      role: "user" as const,
      text: "  Review the Feishu report  \nwith citations.",
      updatedAt: DateTime.makeUnsafe(date),
    },
  };
  const titledThread = {
    ...threadWithHistory("titled-bot-chat", 1),
    botId: id,
    title: "Research",
    titleRenamed: false,
    latestVisibleMessage: feishuThread.latestVisibleMessage,
  };

  using _environment = installFakeEnvironment(
    [
      feishuThread,
      titledThread,
      {
        ...threadWithHistory("untitled-bot-chat", 0),
        botId: id,
        title: "New thread",
      },
    ],
    { acceptCommands: true },
  );
  const bot = {
    id,
    name: "Research",
    slug: "research",
    defaultProjectId: PROJECT_ID,
    modelSelection: null,
    runtimeMode: null,
    interactionMode: null,
    primaryThreadId: feishuThread.id,
    createdAt: date,
    updatedAt: date,
    archivedAt: null,
    soulMarkdown: "",
    memoryMarkdown: "",
    memoryUpdatedAt: null,
    memoryRevisions: [],
  } satisfies BotDetail;
  using _live = answerRpc(WS_METHODS.botsSubscribe, () =>
    Stream.concat(
      Stream.succeed({ type: "snapshot", bots: [bot] } satisfies BotSubscribeEvent),
      Stream.never,
    ),
  );
  using _get = answerRpc(WS_METHODS.botsGet, () => Effect.succeed({ bot }));
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, onboardingCompletedAt: date });
  const router = getRouter(createMemoryHistory({ initialEntries: ["/bots"] }));
  await router.load();
  await using screen = await render(<AppRoot router={router} />, { router: false });
  const sidebar = screen.getByRole("navigation", { name: "Threads" });
  const botSection = sidebar.getByRole("region", { name: "Bots" });
  const workspace = screen.getByRole("main");
  const feishuChat = botSection.getByRole("link", {
    name: "Review the Feishu report",
    exact: true,
  });
  const titledChat = botSection.getByRole("link", { name: "Research", exact: true });
  await expect.element(titledChat).toBeVisible();
  await expect.element(feishuChat).toBeVisible();
  const chatActions = sidebar.getByRole("button", {
    name: "Conversation actions for Review the Feishu report",
  });
  const rename = page.getByRole("menuitem", { name: "Rename thread" });
  const regenerate = page.getByRole("menuitem", { name: "Regenerate title" });
  await feishuChat.click({ button: "right" });
  await rename.click();
  const renameInput = botSection.getByRole("textbox", { name: "Thread title" });
  await expect.element(renameInput).toHaveValue("Research");
  await renameInput.fill("Do not save");
  await userEvent.keyboard("{Escape}");
  await expect.element(feishuChat).toBeVisible();
  await chatActions.click();
  await rename.click();
  await renameInput.fill("Feishu research notes");
  await userEvent.keyboard("{Enter}");
  await expect
    .poll(() => dispatchedCommands())
    .toContainEqual(
      expect.objectContaining({
        type: "thread.metadata.update",
        threadId: feishuThread.id,
        title: "Feishu research notes",
      }),
    );
  await chatActions.click();
  await regenerate.click();
  await expect
    .poll(() => dispatchedCommands())
    .toContainEqual(
      expect.objectContaining({
        type: "thread.metadata.update",
        threadId: feishuThread.id,
        regenerateTitle: true,
      }),
    );
  await sidebar
    .getByRole("button", { name: "Conversation actions for New chat", exact: true })
    .click();
  await expect.element(regenerate).toHaveAttribute("aria-disabled", "true");
  await userEvent.keyboard("{Escape}");
  await titledChat.click();
  const headerActions = workspace.getByRole("button", { name: "Thread actions for Research" });
  await headerActions.click();
  await rename.click();
  const headerTitle = workspace.getByRole("textbox", { name: "Thread title" });
  await headerTitle.fill("Research follow-up");
  await userEvent.keyboard("{Enter}");
  await expect
    .poll(() => dispatchedCommands())
    .toContainEqual(
      expect.objectContaining({
        type: "thread.metadata.update",
        threadId: titledThread.id,
        title: "Research follow-up",
      }),
    );
  await headerActions.click();
  await regenerate.click();
  await expect
    .poll(() => dispatchedCommands())
    .toContainEqual(
      expect.objectContaining({
        type: "thread.metadata.update",
        threadId: titledThread.id,
        regenerateTitle: true,
      }),
    );
});
