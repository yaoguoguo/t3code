import { createMemoryHistory } from "@tanstack/react-router";
import {
  BotId,
  MessageId,
  NodeId,
  ProjectId,
  type ThreadId,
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
import { appAtomRegistry } from "~/rpc/atomRegistry";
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

const date = "2026-06-01T00:00:00.000Z";

function researchBot(id: BotId, primaryThreadId: ThreadId | null) {
  return {
    id,
    name: "Research",
    slug: "research",
    defaultProjectId: PROJECT_ID,
    modelSelection: null,
    runtimeMode: null,
    interactionMode: null,
    primaryThreadId,
    createdAt: date,
    updatedAt: date,
    archivedAt: null,
    soulMarkdown: "",
    memoryMarkdown: "",
    memoryUpdatedAt: null,
    memoryRevisions: [],
  } satisfies BotDetail;
}

it("renames and regenerates Bot conversations from the sidebar and chat header", async () => {
  await page.viewport(1400, 900);
  const id = BotId.make("bot");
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
  const bot = researchBot(id, feishuThread.id);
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
  const showOlder = botSection.getByRole("button", { name: "Show 2 older", exact: true });
  await showOlder.click();
  await expect.element(titledChat).toBeVisible();
  await expect.element(feishuChat).toBeVisible();
  const hideOlder = botSection.getByRole("button", { name: "Hide older", exact: true });
  expect(hideOlder.element().closest("li")?.parentElement).toBe(
    feishuChat.element().closest("li")?.parentElement,
  );
  const chatActions = sidebar.getByRole("button", {
    name: "Conversation actions for Review the Feishu report",
  });
  const chatTime = feishuChat.getByRole("time", { includeHidden: true });
  const chatTitle = feishuChat.getByText("Review the Feishu report", { exact: true });
  await userEvent.hover(botSection.getByRole("link", { name: "Manage bots" }));
  const idleTitleBounds = chatTitle.element().getBoundingClientRect();
  await expect.element(chatTime).toHaveStyle({ opacity: "1" });
  await userEvent.hover(feishuChat);
  await expect.element(chatTime).toHaveStyle({ opacity: "0" });
  expect(chatTitle.element().getBoundingClientRect()).toEqual(idleTitleBounds);
  await userEvent.hover(botSection.getByRole("link", { name: "Manage bots" }));
  feishuChat.element().focus();
  await userEvent.keyboard("{Tab}");
  await expect.element(chatActions).toHaveFocus();
  await expect.element(chatTime).toHaveStyle({ opacity: "0" });
  expect(chatTitle.element().getBoundingClientRect()).toEqual(idleTitleBounds);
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

  await page.viewport(390, 844);
  await page.getByRole("button", { name: "Toggle main sidebar", exact: true }).click();
  const mobileBots = page.getByRole("region", { name: "Bots" });
  const mobileChat = mobileBots.getByRole("link", {
    name: "Review the Feishu report",
    exact: true,
  });
  await mobileChat.click();
  await expect.poll(() => router.state.location.pathname).toContain(feishuThread.id);
  await expect.element(mobileBots).not.toBeInTheDocument();
});

it("shows and opens cross-project Workers from a Bot conversation's expanded tree", async () => {
  appAtomRegistry.reset();
  await page.viewport(1200, 800);
  const id = BotId.make("bot");
  const parent = { ...threadWithHistory("bot-parent", 1), botId: id, title: "Release research" };
  const targetProject = { id: ProjectId.make("worker-repo"), title: "Worker repository" };
  const child = {
    ...threadWithHistory("bot-child", 1),
    botId: id,
    delegatedSubagentOf: parent.id,
    projectId: targetProject.id,
    branch: "feat/release-worker",
  };
  const approval = NodeId.make("native-approval");
  using _environment = installFakeEnvironment(
    [
      {
        ...parent,
        subtaskAttention: [{ id: approval, kind: "approval" }],
        subtasks: [
          {
            id: approval,
            title: "Inspect branch",
            status: "running",
            childThreadId: null,
            detail: "Checking branch rules",
          },
          {
            id: NodeId.make("completed"),
            title: "Verify release",
            status: "completed",
            childThreadId: child.id,
          },
        ],
      },
      child,
    ],
    { extraProjects: [targetProject] },
  );
  const bot = researchBot(id, parent.id);
  const idleBot = {
    ...researchBot(BotId.make("idle-bot"), null),
    name: "Idle bot",
    slug: "idle-bot",
  };
  using _live = answerRpc(WS_METHODS.botsSubscribe, () =>
    Stream.concat(
      Stream.succeed({ type: "snapshot", bots: [bot, idleBot] } satisfies BotSubscribeEvent),
      Stream.never,
    ),
  );
  using _get = answerRpc(WS_METHODS.botsGet, () => Effect.succeed({ bot }));
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, onboardingCompletedAt: date });
  const router = getRouter(createMemoryHistory({ initialEntries: ["/bots"] }));
  await router.load();
  await using screen = await render(<AppRoot router={router} />, { router: false });
  const bots = screen.getByRole("region", { name: "Bots" });
  const botRow = bots.getByRole("button", { name: "Research", exact: true });
  const chat = bots.getByRole("link", { name: "Release research", exact: true });
  const toggle = bots.getByRole("button", { name: "2 subtasks", exact: true });
  await expect.element(toggle).toHaveAttribute("aria-expanded", "true");
  expect(chat.element().closest("li")?.parentElement?.id).toBe(
    botRow.element().getAttribute("aria-controls"),
  );
  const startChat = bots.getByRole("button", { name: "Start chat", exact: true });
  await expect.element(startChat).toBeVisible();
  expect(startChat.element().closest("li")?.parentElement?.id).toBe(
    bots
      .getByRole("button", { name: "Idle bot", exact: true })
      .element()
      .getAttribute("aria-controls"),
  );
  expect(toggle.element().parentElement?.closest("a, button, [role=button]")).toBeNull();
  await expect.element(bots.getByText("2 subtasks", { exact: true })).not.toBeInTheDocument();
  const native = bots.getByRole("button", { name: "Inspect branch Approval" });
  const completed = bots.getByRole("button", { name: /Verify release/ });
  await expect.element(native).toBeVisible();
  await expect.element(completed).toBeVisible();
  await expect.element(completed.getByText(targetProject.title, { exact: true })).toBeVisible();
  await expect.element(completed.getByText(child.branch, { exact: true })).toBeVisible();
  await expect.element(completed).not.toHaveAttribute("aria-current");
  const tree = document.getElementById(toggle.element().getAttribute("aria-controls")!);
  expect(tree?.contains(native.element())).toBe(true);
  expect(native.element().parentElement?.closest("a, button, [role=button]")).toBeNull();
  await native.click();
  await expect.element(page.getByRole("dialog").getByText("Checking branch rules")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await toggle.click();
  await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
  await expect.element(bots.getByText("· 1 Approval")).toBeVisible();
  await expect.element(completed).not.toBeInTheDocument();
  expect(router.state.location.pathname).toBe("/bots");

  const projectPicker = screen.getByRole("combobox", { name: "Projects", exact: true });
  await projectPicker.click();
  await page.getByRole("option", { name: targetProject.title, exact: true }).click();
  await expect.element(chat).toBeVisible();

  await page.viewport(390, 844);
  await page.getByRole("button", { name: "Toggle main sidebar", exact: true }).click();
  const mobileBots = page.getByRole("region", { name: "Bots" });
  const mobileChild = mobileBots.getByRole("button", { name: /Verify release/ });
  await mobileBots.getByRole("button", { name: "2 subtasks", exact: true }).click();
  await expect.element(mobileChild).toBeVisible();
  await mobileChild.click();
  await expect.poll(() => router.state.location.pathname).toContain(child.id);
  await expect.element(mobileBots).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Toggle main sidebar", exact: true }).click();
  const mobileChat = mobileBots.getByRole("link", { name: "Release research", exact: true });
  await expect.element(mobileChat).toHaveAttribute("aria-current", "true");
  await expect.element(mobileChild).toBeVisible();
  await expect.element(mobileChild).toHaveAttribute("aria-current", "true");
  await expect.element(mobileChild).toHaveClass("bg-sidebar-row-active");
  await expect
    .element(page.getByRole("combobox", { name: `Projects: ${targetProject.title}`, exact: true }))
    .toBeVisible();
  const activeCard = mobileChat.element().closest(".bg-sidebar-row-active");
  expect(activeCard?.contains(mobileChild.element())).toBe(true);
  expect(mobileChild.element().getBoundingClientRect().right).toBeLessThanOrEqual(390);
});
