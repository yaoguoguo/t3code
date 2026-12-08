import { createMemoryHistory } from "@tanstack/react-router";
import {
  BotId,
  MessageId,
  NodeId,
  ORCHESTRATION_V2_WS_METHODS,
  ProjectId,
  ProviderInstanceId,
  ScheduledTaskId,
  ThreadId,
  WS_METHODS,
  type AgentToolsListInput,
  type BotDetail,
  type BotCommentTrackedItemInput,
  type BotCreateTrackedItemInput,
  type BotSnoozeTrackedItemInput,
  type BotTrackedItemDetail,
  type BotWaitSummary,
  type BotFileEntry,
  type BotListFilesInput,
  type BotReadFileInput,
  type BotWriteFileInput,
  type BotDeleteFileInput,
  type BotCreateThreadInput,
  type BotFeishuConfig,
  type BotFeishuUpsertInput,
  type BotLinearConfig,
  type BotLinearUpsertInput,
  type BotSubscribeEvent,
  type BotThreadSummary,
  type OrchestrationV2Command,
  type ProjectListEntriesInput,
  type ScheduledTask,
  type ScheduledTaskUpsertInput,
  type TerminalOpenInput,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as DateTime from "effect/DateTime";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { AppRoot } from "~/AppRoot";
import { openCommandPalette } from "~/commandPaletteBus";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { startI18n, whenLocaleReady } from "~/i18n/runtime";
import { getRouter } from "~/router";
import {
  answerRpc,
  CLAUDE_PROVIDER,
  CODEX_PROVIDER,
  dispatchedCommands,
  ENVIRONMENT_ID,
  installFakeEnvironment,
  PROJECT_ID,
  setFakeThreadArchived,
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

it("manages a bot from creation through its primary chat", async () => {
  await page.viewport(1400, 900);
  const id = BotId.make("bot-1");
  const date = "2099-01-01T00:00:00.000Z";
  const recent = DateTime.makeUnsafe(date);
  const archivedChatId = ThreadId.make("archived-chat");
  const feishuThread = {
    ...threadWithHistory("feishu-chat", 0),
    title: "Research",
    latestVisibleMessage: {
      id: MessageId.make("feishu-visible-message"),
      role: "user" as const,
      text: "  Review the Feishu report  \nwith citations.",
      updatedAt: DateTime.makeUnsafe(date),
    },
  };
  using _environment = installFakeEnvironment(
    [
      { ...threadWithHistory("bot-thread", 0), title: "New thread", botId: id },
      { ...feishuThread, botId: id, updatedAt: recent },
      {
        ...threadWithHistory("empty-bot-chat", 0),
        title: "New thread",
        botId: id,
        updatedAt: recent,
      },
      {
        ...threadWithHistory("working-chat", 1),
        title: "Working chat",
        botId: id,
        status: "running",
      },
      {
        ...threadWithHistory("settled-chat", 0),
        title: "Settled chat",
        botId: id,
        updatedAt: recent,
        settledAt: recent,
      },
      { ...threadWithHistory("quiet-chat", 0), title: "Quiet chat", botId: id },
      {
        ...threadWithHistory(archivedChatId, 1),
        title: "Archived chat",
        botId: id,
        updatedAt: recent,
      },
    ],
    {
      acceptCommands: true,
      extraProjects: [{ id: ProjectId.make("project-tiktok"), title: "TikTok" }],
      providers: [CODEX_PROVIDER, CLAUDE_PROVIDER],
      settings: {
        providerInstances: {
          claudeAgent: { driver: "claudeAgent", enabled: false },
        },
        providerModelPreferences: {
          codex: { hiddenModels: ["gpt-5.5"], modelOrder: [] },
        },
      },
    },
  );
  const threadId = ThreadId.make("bot-thread");
  let wait: BotWaitSummary = {
    id: "wait-1",
    botId: id,
    threadId,
    itemId: "item-1",
    itemNumber: 1,
    kind: "pull_request",
    label: "Review CI",
    prompt: "Check the run",
    prUrl: "https://github.com/acme/app/pull/42",
    wakeAt: date,
    status: "waiting",
    outcomeSummary: null,
    createdAt: date,
    updatedAt: date,
    endedAt: null,
  };
  using _listWaits = answerRpc(WS_METHODS.botsListWaits, ({ botId, includeEnded }) => {
    expect(botId).toBe(id);
    return Effect.succeed({ waits: includeEnded || wait.status === "waiting" ? [wait] : [] });
  });
  using _cancelWait = answerRpc(WS_METHODS.botsCancelWait, (input) =>
    Effect.sync(() => {
      expect(input).toEqual({ botId: id, waitId: wait.id });
      wait = { ...wait, status: "cancelled", endedAt: date, outcomeSummary: "Wait cancelled" };
      return { wait };
    }),
  );
  const workerThreadId = ThreadId.make("worker-thread");
  const newThreadId = ThreadId.make("new-bot-thread");
  const listeners = new Set<(snapshot: BotSubscribeEvent) => void>();
  let snapshot: BotSubscribeEvent = { type: "snapshot", bots: [] };
  const publish = (next: BotSubscribeEvent) => {
    snapshot = next;
    for (const listener of listeners) listener(snapshot);
  };
  let bot: BotDetail = {
    id,
    name: "",
    homePath: "/state/bots/bot-1",
    slug: "research--bot-1",
    defaultProjectId: null,
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "model" },
    runtimeMode: null,
    interactionMode: null,
    primaryThreadId: null,
    createdAt: date,
    updatedAt: date,
    archivedAt: null,
    soulMarkdown: "",
    memoryMarkdown: "",
    memoryUpdatedAt: null,
    memoryRevisions: [],
  };
  const update = (next: Partial<BotDetail>) => {
    bot = { ...bot, ...next };
    publish({ type: "snapshot", bots: [bot] });
    return { bot };
  };
  using _live = answerRpc(WS_METHODS.botsSubscribe, () =>
    Stream.callback<BotSubscribeEvent>((queue) => {
      const listener = (value: BotSubscribeEvent) => {
        Queue.offerUnsafe(queue, value);
      };
      return Effect.acquireRelease(
        Effect.sync(() => {
          listeners.add(listener);
          listener(snapshot);
        }),
        () =>
          Effect.sync(() => {
            listeners.delete(listener);
          }),
      );
    }),
  );
  using _get = answerRpc(WS_METHODS.botsGet, () => Effect.succeed({ bot }));
  const historyEntry = (id: ThreadId, title: string): BotThreadSummary => ({
    id,
    projectId: PROJECT_ID,
    title,
    status: "idle",
    isPrimary: id === threadId,
    readOnly: false,
    settled: false,
    latestMessageExcerpt: null,
    archivedAt: null,
    createdAt: date,
    updatedAt: date,
  });
  let archivedChatAt: string | null = null;
  using _history = answerRpc(WS_METHODS.botsListThreads, () =>
    Effect.succeed({
      threads: [
        historyEntry(threadId, "Primary conversation"),
        historyEntry(feishuThread.id, "Review the Feishu report"),
        historyEntry(ThreadId.make("empty-bot-chat"), "Empty conversation"),
        historyEntry(ThreadId.make("working-chat"), "Working chat"),
        historyEntry(ThreadId.make("settled-chat"), "Settled chat"),
        historyEntry(ThreadId.make("quiet-chat"), "Quiet chat"),
        {
          ...historyEntry(archivedChatId, "Archived chat"),
          archivedAt: archivedChatAt,
          latestMessageExcerpt: "Hidden citations",
        },
      ],
    }),
  );
  using _tools = answerRpc(WS_METHODS.toolsList, () =>
    Effect.succeed({ mcpServers: [], skills: [] }),
  );
  let feishu: BotFeishuConfig | null = null;
  const webhook = {
    path: "/api/hooks/bot-feishu%3Abot-1/hook-token",
    url: "https://hooks.example.test/bot-1/hook-token",
  };
  using _feishuGet = answerRpc(WS_METHODS.botsFeishuGet, () => Effect.succeed({ config: feishu }));
  const saveFeishu = vi.fn((input: BotFeishuUpsertInput) => {
    feishu = {
      botId: input.botId,
      appId: input.appId,
      domain: input.domain,
      enabled: input.enabled,
      dmThreadMode: input.dmThreadMode,
      requireMentionInGroup: input.requireMentionInGroup,
      whoCanAskMode: input.whoCanAskMode,
      allowedSenderOpenIds: input.allowedSenderOpenIds,
      hasAppSecret: Boolean(input.appSecret),
      hasEncryptKey: false,
      hasVerificationToken: false,
      botOpenId: null,
      botAppName: null,
      webhook,
      lastEventAt: null,
      lastError: null,
      createdAt: date,
      updatedAt: date,
    };
    return { config: feishu };
  });
  using _feishuSave = answerRpc(WS_METHODS.botsFeishuUpsert, (input: BotFeishuUpsertInput) =>
    Effect.sync(() => saveFeishu(input)),
  );
  using _feishuTest = answerRpc(WS_METHODS.botsFeishuTestConnection, () =>
    Effect.sync(() => {
      if (feishu === null) throw new Error("Feishu must be configured before testing it");
      feishu = { ...feishu, botOpenId: "ou_test", botAppName: "Research Feishu" };
      return { ok: true, botOpenId: feishu.botOpenId, botAppName: feishu.botAppName, error: null };
    }),
  );
  using _feishuBindings = answerRpc(WS_METHODS.botsFeishuListBindings, () =>
    Effect.succeed({
      bindings: [
        {
          botId: id,
          externalChatId: "oc_test",
          externalRootId: "",
          chatType: "p2p",
          threadId: feishuThread.id,
          lastExternalMessageId: null,
          lastSenderOpenId: "ou_recent",
          updatedAt: date,
        },
      ],
    }),
  );
  using _linearGet = answerRpc(WS_METHODS.botsLinearGet, () => Effect.succeed({ config: null }));
  const schedule: ScheduledTask = {
    id: ScheduledTaskId.make("nightly"),
    title: "Look for new research",
    prompt: "Check new sources",
    enabled: true,
    schedule: { type: "interval", everyMs: 60_000 },
    projectId: ProjectId.make("project"),
    threadId: null,
    botId: id,
    readOnly: true,
    workspaceStrategy: { type: "root" },
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "model" },
    runtimeMode: "full-access",
    interactionMode: "plan",
    createdBy: "user",
    creationSource: "web",
    createdAt: date,
    updatedAt: date,
    nextRunAt: null,
    lastRunAt: date,
    lastRunStatus: "succeeded",
    lastRunError: null,
    runCount: 1,
  };
  using _schedules = answerRpc(WS_METHODS.scheduledTasksSubscribe, () =>
    Stream.make({
      tasks: [
        schedule,
        { ...schedule, id: ScheduledTaskId.make("unbound"), botId: null, title: "Unbound task" },
      ],
    }),
  );
  using _upsert = answerRpc(WS_METHODS.botsUpsert, (input: Partial<BotDetail>) =>
    Effect.sync(() => update(input)),
  );
  using _save = answerRpc(WS_METHODS.botsUpdateMemory, (input: { content: string }) =>
    Effect.sync(() =>
      update({
        memoryMarkdown: input.content,
        memoryUpdatedAt: date,
        memoryRevisions: [{ id: "1", bytes: 10, updatedAt: date }],
      }),
    ),
  );
  using _restore = answerRpc(WS_METHODS.botsRestoreMemory, () =>
    Effect.sync(() => update({ memoryMarkdown: "Old memory" })),
  );
  using _tidy = answerRpc(WS_METHODS.botsTidyMemory, () =>
    Effect.sync(() => ({
      ...update({ memoryMarkdown: "Tidied memory", lastMemoryTidiedAt: date }),
      changed: true,
      summary: "Consolidated duplicate notes.",
    })),
  );
  const createSchedule = vi.fn((input: ScheduledTaskUpsertInput) => ({
    task: { ...schedule, ...input },
  }));
  using _createSchedule = answerRpc(
    WS_METHODS.scheduledTasksUpsert,
    (input: ScheduledTaskUpsertInput) => Effect.sync(() => createSchedule(input)),
  );
  using _items = answerRpc(WS_METHODS.botsListItems, () =>
    Effect.succeed({
      items: [
        {
          id: "worker:citations",
          kind: "worker",
          bucket: "done",
          taskId: NodeId.make("worker"),
          title: "Check citations",
          threadId: workerThreadId,
          remoteEnvironmentId: null,
          status: "completed",
          branch: "research",
          worktreePath: null,
          pendingRequestKind: null,
          hasProposedPlan: false,
          pullRequests: [],
          updatedAt: date,
        },
      ],
    }),
  );
  const createChat = vi.fn((_input: BotCreateThreadInput) => ({ bot, threadId: newThreadId }));
  using _new = answerRpc(WS_METHODS.botsCreateThread, (input: BotCreateThreadInput) =>
    Effect.sync(() => createChat(input)),
  );
  using _archive = answerRpc(WS_METHODS.botsSetArchived, (input: { archived: boolean }) =>
    Effect.sync(() => update({ archivedAt: input.archived ? date : null })),
  );
  using _delete = answerRpc(WS_METHODS.botsDelete, () =>
    Effect.sync(() => {
      publish({ type: "snapshot", bots: [] });
      return { botId: id };
    }),
  );
  using _open = answerRpc(WS_METHODS.botsOpenPrimaryThread, () =>
    Effect.sync(() => ({
      ...update({ primaryThreadId: threadId }),
      threadId,
      created: true,
    })),
  );
  const listEntries = vi.fn(({ cwd, directoryPath }: ProjectListEntriesInput) => ({
    entries:
      cwd !== bot.homePath
        ? [{ path: "project-only.txt", kind: "file" }]
        : directoryPath === ""
          ? [
              { path: "SOUL.md", kind: "file" },
              { path: "MEMORY.md", kind: "file" },
              { path: "memory", kind: "directory" },
              { path: "report.md", kind: "file" },
            ]
          : [],
    truncated: false,
  }));
  using _listEntries = answerRpc(WS_METHODS.projectsListEntries, (input: ProjectListEntriesInput) =>
    Effect.sync(() => listEntries(input)),
  );
  const terminalOpened = vi.fn();
  using _terminal = answerRpc(WS_METHODS.terminalOpen, (input: TerminalOpenInput) => {
    terminalOpened(input);
    return Effect.never;
  });
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, onboardingCompletedAt: date });
  const router = getRouter(createMemoryHistory({ initialEntries: ["/bots"] }));
  await router.load();
  // The app root brings its own router.
  await using screen = await render(<AppRoot router={router} />, { router: false });

  await expect.element(screen.getByText("No bots yet")).toBeVisible();
  const newBotButtons = screen
    .getByRole("main")
    .getByRole("button", { name: "New bot", exact: true });
  await expect.poll(() => newBotButtons.elements().length).toBe(1);
  await newBotButtons.click();
  const createDialog = page.getByRole("dialog", { name: "New bot" });
  const botName = createDialog.getByRole("textbox", { name: "Bot name" });
  await expect.element(botName).toHaveFocus();
  await createDialog.getByRole("button", { name: "Research", exact: true }).click();
  await expect.element(botName).toHaveValue("Research");
  const iconPicker = page.getByRole("dialog", { name: "Choose bot icon" });
  await createDialog.getByRole("button", { name: "Change icon" }).click();
  await iconPicker.getByRole("button", { name: "Save icon" }).click();
  await createDialog.getByRole("button", { name: "Reset icon" }).click();
  await expect
    .element(createDialog.getByRole("button", { name: "Reset icon" }))
    .not.toBeInTheDocument();
  await createDialog.getByRole("button", { name: "Change icon" }).click();
  await iconPicker.getByRole("button", { name: "Emoji", exact: true }).click();
  await iconPicker.getByRole("textbox", { name: "Custom emoji" }).fill("🧪");
  await iconPicker.getByRole("button", { name: "Save icon" }).click();
  await createDialog.getByRole("textbox", { name: /SOUL.md/ }).fill("Help with research");
  await createDialog.getByRole("button", { name: "Defaults & initial memory" }).click();
  await createDialog.getByRole("combobox", { name: "Default model" }).click();
  await expect.element(page.getByRole("option", { name: "Codex · GPT-5.4" })).toBeVisible();
  await expect
    .element(page.getByRole("option", { name: "Codex · GPT-5.5" }))
    .not.toBeInTheDocument();
  await expect
    .element(page.getByRole("option", { name: "Claude · Claude Opus 4.6" }))
    .not.toBeInTheDocument();
  await page.getByRole("option", { name: "Inherit project default" }).click();
  await createDialog.getByRole("textbox", { name: "MEMORY.md" }).fill("Initial notes");
  await createDialog.getByRole("button", { name: "Create", exact: true }).click();
  const workspace = screen.getByRole("main");
  const breadcrumb = workspace.getByRole("navigation", { name: "Bots breadcrumb" });
  const botCard = workspace.getByRole("link", { name: "Configure Research" });
  await breadcrumb.getByRole("link", { name: "Bots" }).click();
  await expect.element(botCard).toBeVisible();
  expect(newBotButtons.elements()).toHaveLength(1);
  expect(bot.icon).toEqual({ kind: "emoji", emoji: "🧪" });
  await expect.element(botCard.getByText("🧪", { exact: true })).toBeVisible();
  await expect.element(workspace.getByText("Select a bot")).not.toBeInTheDocument();
  await expect
    .element(workspace.getByRole("complementary", { name: "Bot list" }))
    .not.toBeInTheDocument();
  await workspace.getByRole("button", { name: "Open chat", exact: true }).click();
  await vi.waitFor(() => expect(router.state.location.pathname).toMatch(/\/bot-thread$/));
  await page.getByRole("button", { name: "Toggle right panel", exact: true }).click();
  await page.getByRole("button", { name: /^Files/ }).click();
  await vi.waitFor(() =>
    expect(listEntries).toHaveBeenCalledWith({ cwd: bot.homePath, directoryPath: "" }),
  );
  await vi.waitFor(() => {
    const tree = screen.container.querySelector("file-tree-container")?.shadowRoot;
    const paths = Array.from(tree?.querySelectorAll("[data-item-path]") ?? [], (row) =>
      row.getAttribute("data-item-path"),
    );
    expect(paths).toEqual(expect.arrayContaining(["SOUL.md", "MEMORY.md", "memory/", "report.md"]));
    expect(paths).not.toContain("project-only.txt");
  });
  await page.getByRole("button", { name: "Toggle terminal drawer", exact: true }).click();
  await vi.waitFor(() =>
    expect(terminalOpened).toHaveBeenCalledWith(
      expect.objectContaining({ threadId, cwd: bot.homePath }),
    ),
  );
  await page.getByRole("button", { name: "Toggle terminal drawer", exact: true }).click();
  await page.getByRole("button", { name: "Toggle right panel", exact: true }).click();
  await router.navigate({ to: "/bots" });
  await botCard.click();
  await expect.element(botCard).not.toBeInTheDocument();
  await workspace.getByRole("button", { name: "Settings", exact: true }).click();
  await workspace.getByRole("button", { name: "Reset icon" }).click();
  await expect.poll(() => bot.icon).toBeNull();
  await workspace.getByRole("button", { name: "Change icon", exact: true }).click();
  await iconPicker.getByRole("button", { name: "Save icon" }).click();
  await expect.poll(() => bot.icon).toMatchObject({ kind: "lucide", name: "folder-code" });
  await expect
    .element(workspace.getByRole("textbox", { name: "Name", exact: true }))
    .toHaveValue("Research");
  await workspace.getByRole("switch", { name: "Enabled", exact: true }).click();
  await expect.poll(() => bot.enabled).toBe(false);
  await expect
    .element(
      screen.getByRole("navigation", { name: "Threads" }).getByText("Paused", { exact: true }),
    )
    .toBeVisible();
  await workspace.getByRole("switch", { name: "Enabled", exact: true }).click();
  await expect.poll(() => bot.enabled).toBe(true);
  await workspace.getByRole("combobox", { name: "Memory maintenance" }).click();
  await page.getByRole("option", { name: "Daily" }).click();
  await workspace.getByLabelText("Daily time").fill("22:30");
  await workspace.getByRole("button", { name: "Save memory settings" }).click();
  await expect
    .poll(() => bot)
    .toMatchObject({
      autoTidyMemoryEnabled: true,
      autoTidyMode: "daily",
      autoTidyTimeOfDay: "22:30",
    });
  await workspace.getByRole("switch", { name: "Task completed" }).click();
  await expect.poll(() => bot.notifications?.onCompleted).toBe(false);
  await workspace.getByRole("switch", { name: "Mute notifications" }).click();
  await expect.element(workspace.getByRole("switch", { name: "Needs permission" })).toBeDisabled();
  await expect.poll(() => bot.notifications?.muted).toBe(true);
  await workspace.getByRole("button", { name: "Automations", exact: true }).click();
  const waits = workspace.getByRole("region", { name: "Active waits" });
  await expect.element(waits.getByText("Review CI", { exact: true })).toBeVisible();
  await expect
    .element(waits.getByRole("link"))
    .toHaveAttribute("href", "https://github.com/acme/app/pull/42");
  await expect.element(waits.getByText("Item #1", { exact: true })).toBeVisible();
  await waits.getByRole("button", { name: "Cancel wait" }).click();
  await expect.element(waits.getByText("No active waits")).toBeVisible();
  await waits.getByRole("checkbox", { name: "Include ended waits" }).click();
  await expect.element(waits.getByText("Wait cancelled", { exact: true })).toBeVisible();
  await expect.element(waits.getByRole("button", { name: "Cancel wait" })).not.toBeInTheDocument();
  await expect.element(workspace.getByText("Not configured", { exact: true })).toBeVisible();
  await screen.getByRole("button", { name: "Feishu / Lark" }).click();
  await screen.getByRole("textbox", { name: "App ID" }).fill("cli_test");
  await screen.getByLabelText("App Secret").fill("test-app-secret");
  await screen.getByRole("button", { name: "Save Feishu channel" }).click();
  await expect
    .element(screen.getByRole("textbox", { name: "Webhook URL" }))
    .toHaveValue(webhook.url);
  await expect.element(workspace.getByText("Connected", { exact: true })).toBeVisible();
  expect(saveFeishu).toHaveBeenCalledWith(
    expect.objectContaining({
      botId: id,
      appId: "cli_test",
      appSecret: "test-app-secret",
      requireMentionInGroup: true,
    }),
  );
  await expect.element(screen.getByLabelText("App Secret")).toHaveValue("");
  await screen.getByRole("button", { name: "Test connection" }).click();
  await expect.element(screen.getByText("Research Feishu · ou_test")).toBeVisible();
  await expect
    .element(screen.getByRole("link", { name: "oc_test" }))
    .toHaveAttribute("href", expect.stringContaining(`/${feishuThread.id}`));
  await screen.getByRole("combobox", { name: "Who can ask" }).click();
  await page.getByRole("option", { name: "Only allowed users" }).click();
  await screen.getByRole("button", { name: "Add ou_recent", exact: true }).click();
  await screen.getByRole("textbox", { name: "Feishu open_id" }).fill("ou_manual");
  await screen.getByRole("button", { name: "Add sender", exact: true }).click();
  await screen.getByRole("button", { name: "Remove ou_recent" }).click();
  await screen.getByRole("button", { name: "Save Feishu channel" }).click();
  expect(saveFeishu).toHaveBeenLastCalledWith(
    expect.objectContaining({
      whoCanAskMode: "allowlist",
      allowedSenderOpenIds: ["ou_manual"],
    }),
  );
  await page.viewport(390, 844);
  await expect
    .element(screen.getByRole("textbox", { name: "Webhook URL" }))
    .toHaveValue(webhook.url);
  await expect.element(screen.getByRole("link", { name: "oc_test" })).toBeVisible();
  await page.viewport(1400, 900);
  await screen.getByRole("button", { name: "Feishu / Lark" }).click();
  await expect.element(screen.getByText("Look for new research")).toBeVisible();
  await expect.element(screen.getByText("Read-only", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("Unbound task", { exact: true })).not.toBeInTheDocument();
  await workspace.getByRole("button", { name: "Items", exact: true }).click();
  await workspace.getByRole("button", { name: "Live threads & workers" }).click();
  await expect.element(screen.getByRole("link", { name: "Check citations" })).toBeVisible();
  const liveFilters = workspace.getByRole("group", { name: "Filter live threads & workers" });
  await liveFilters.getByRole("button", { name: "Needs you 0" }).click();
  await expect
    .element(screen.getByRole("link", { name: "Check citations" }))
    .not.toBeInTheDocument();
  await liveFilters.getByRole("button", { name: "Done 1" }).click();
  await expect.element(screen.getByRole("link", { name: "Check citations" })).toBeVisible();
  await workspace.getByRole("button", { name: "Automations", exact: true }).click();
  await screen.getByRole("button", { name: "Add look-around" }).click();
  await screen.getByRole("textbox", { name: "Title" }).fill("Review queue");
  await screen.getByRole("textbox", { name: "Prompt" }).fill("Check open reviews");
  await screen.getByRole("button", { name: "Create schedule" }).click();
  await vi.waitFor(() =>
    expect(createSchedule).toHaveBeenCalledWith(
      expect.objectContaining({
        botId: id,
        title: "Review queue",
        threadMode: "fresh_session",
        projectId: PROJECT_ID,
        readOnly: true,
        schedule: { type: "fixed_time", timeOfDay: "09:00" },
      }),
    ),
  );
  await workspace.getByRole("button", { name: "Identity", exact: true }).click();
  await expect.element(workspace.getByText("Daily at 22:30 (server time)")).toBeVisible();
  await expect
    .element(screen.getByRole("textbox", { name: "MEMORY.md" }))
    .toHaveValue("Initial notes");
  await screen.getByRole("textbox", { name: "SOUL.md" }).fill("Check sources");
  await screen.getByRole("button", { name: "Save soul" }).click();
  await expect.element(screen.getByRole("button", { name: "Save soul" })).toBeDisabled();
  await screen.getByRole("textbox", { name: "MEMORY.md" }).fill("New memory");
  await screen.getByRole("button", { name: "Save memory" }).click();
  await screen.getByText("Memory revisions").click();
  await screen.getByRole("button", { name: "Restore", exact: true }).click();
  await expect
    .element(screen.getByRole("textbox", { name: "MEMORY.md" }))
    .toHaveValue("Old memory");
  await screen.getByRole("button", { name: "Tidy memory" }).click();
  await expect
    .element(screen.getByRole("status").filter({ hasText: "Consolidated duplicate notes." }))
    .toBeVisible();
  await expect
    .element(screen.getByRole("textbox", { name: "MEMORY.md" }))
    .toHaveValue("Tidied memory");
  const sidebar = screen.getByRole("navigation", { name: "Threads" });
  await sidebar.getByRole("link", { name: "View all chats" }).click();
  await expect.element(workspace.getByRole("button", { name: "All 7", exact: true })).toBeVisible();
  expect(router.state.location.search).toMatchObject({ bot: id, tab: "chats" });
  {
    using _archiveChat = answerRpc(
      ORCHESTRATION_V2_WS_METHODS.dispatchCommand,
      (command: OrchestrationV2Command) =>
        Effect.suspend(() => {
          expect(command).toMatchObject({ type: "thread.archive", threadId: archivedChatId });
          archivedChatAt = date;
          return setFakeThreadArchived(archivedChatId, DateTime.makeUnsafe(date));
        }),
    );
    await sidebar
      .getByRole("button", { name: "Conversation actions for Archived chat", exact: true })
      .click();
    await page.getByRole("menuitem", { name: "Archive thread", exact: true }).click();
    await expect
      .element(sidebar.getByRole("link", { name: "Archived chat", exact: true }))
      .not.toBeInTheDocument();
  }
  await router.navigate({
    to: "/$environmentId/$threadId",
    params: { environmentId: ENVIRONMENT_ID, threadId },
  });
  await workspace.getByRole("button", { name: "Research", exact: true }).click();
  const inspector = page.getByRole("dialog", { name: "Bot inspector" });
  await inspector.getByRole("button", { name: "Bot actions" }).click();
  await page.getByRole("menuitem", { name: "Archive", exact: true }).click();
  await expect
    .element(sidebar.getByRole("link", { name: "View all chats" }))
    .not.toBeInTheDocument();
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
  expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${threadId}`);
  await expect.element(sidebar.getByText("Working chat", { exact: true })).not.toBeInTheDocument();
  const threadSearch = sidebar.getByRole("combobox", { name: "Search threads" });
  await threadSearch.fill("Working chat");
  await expect.element(sidebar.getByText("Working chat", { exact: true })).toBeVisible();
  await threadSearch.fill("");
  await router.navigate({ to: "/bots" });
  await expect.element(screen.getByText("No active bots")).toBeVisible();
  await workspace.getByRole("button", { name: "Archived 1", exact: true }).click();
  await botCard.click();
  await expect
    .element(workspace.getByRole("button", { name: "Chats", exact: true }))
    .toHaveAttribute("aria-pressed", "true");
  await expect.element(workspace.getByRole("link", { name: "Primary conversation" })).toBeVisible();
  await expect.element(workspace.getByRole("button", { name: "All 7", exact: true })).toBeVisible();
  const archivedChat = workspace.getByRole("link", { name: /^Archived chat/ });
  await expect.element(archivedChat).toBeVisible();
  await page.viewport(390, 844);
  await expect.element(workspace.getByRole("searchbox", { name: "Search chats" })).toBeVisible();
  await expect.element(archivedChat).toBeVisible();
  await page.viewport(1400, 900);
  await expect
    .element(workspace.getByRole("button", { name: "New chat", exact: true }))
    .not.toBeInTheDocument();
  await archivedChat.click();
  await vi.waitFor(() => expect(router.state.location.pathname).toMatch(/\/archived-chat$/));
  await expect.element(workspace.getByText("archived-chat: question 0")).toBeVisible();
  await router.navigate({ to: "/bots", search: { env: ENVIRONMENT_ID, bot: id, archived: true } });
  await workspace.getByRole("button", { name: "Archived 1", exact: true }).click();
  await workspace.getByRole("searchbox", { name: "Search chats" }).fill("hidden citations");
  await expect.element(archivedChat).toBeVisible();
  {
    using _unarchiveThread = answerRpc(
      ORCHESTRATION_V2_WS_METHODS.dispatchCommand,
      (command: OrchestrationV2Command) =>
        Effect.suspend(() => {
          expect(command).toMatchObject({ type: "thread.unarchive", threadId: archivedChatId });
          archivedChatAt = null;
          return setFakeThreadArchived(archivedChatId, null);
        }),
    );
    await workspace.getByRole("button", { name: "Unarchive", exact: true }).click();
    await expect
      .element(workspace.getByRole("button", { name: "Archived 0", exact: true }))
      .toBeVisible();
    await expect.element(archivedChat).not.toBeInTheDocument();
  }
  await workspace.getByRole("button", { name: "Identity", exact: true }).click();
  await expect
    .element(screen.getByRole("textbox", { name: "SOUL.md" }))
    .toHaveValue("Check sources");
  await workspace.getByRole("button", { name: "Bot actions" }).click();
  await page.getByRole("menuitem", { name: "Unarchive", exact: true }).click();
  await workspace.getByRole("button", { name: "Active 1", exact: true }).click();
  const botSection = sidebar.getByRole("region", { name: "Bots" });
  const botRow = sidebar.getByRole("button", { name: /^Research(?:\s+\d+)?$/ });
  const projectPicker = (name: string) => sidebar.getByRole("combobox", { name, exact: true });
  update({ primaryThreadId: threadId });
  await router.navigate({
    to: "/$environmentId/$threadId",
    params: { environmentId: ENVIRONMENT_ID, threadId },
  });
  await expect.element(botRow).toBeVisible();
  await projectPicker("Projects").click();
  await page.getByRole("option", { name: "TikTok" }).click();
  await expect.element(projectPicker("Projects: TikTok")).toBeVisible();
  await expect.element(botSection).not.toBeInTheDocument();
  expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${threadId}`);
  await projectPicker("Projects: TikTok").click();
  await page.getByRole("option", { name: "render", exact: true }).click();
  await expect.element(botRow).toBeVisible();
  await botSection.getByRole("button", { name: "New bot", exact: true }).click();
  await createDialog.getByRole("button", { name: "Defaults & initial memory" }).click();
  await expect
    .element(createDialog.getByRole("combobox", { name: "Default project" }))
    .toHaveTextContent("render");
  await createDialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await botSection.getByRole("button", { name: "New chat for Research" }).click();
  await vi.waitFor(() => expect(router.state.location.pathname).toMatch(/\/new-bot-thread$/));
  expect(createChat).toHaveBeenCalledWith({ botId: id, projectId: PROJECT_ID });
  await projectPicker("Projects: render").click();
  await page.getByRole("option", { name: "All projects" }).click();
  await router.navigate({ to: "/bots" });
  await sidebar.getByRole("combobox", { name: "Search threads" }).fill("bot-thread");
  await expect.element(botRow).not.toBeInTheDocument();
  await sidebar.getByRole("combobox", { name: "Search threads" }).fill("");
  const primaryChat = sidebar.getByRole("link", { name: "Primary chat", exact: true });
  const feishuChat = sidebar.getByRole("link", { name: "Review the Feishu report", exact: true });
  await expect.element(botRow).toHaveAttribute("aria-expanded", "true");
  await expect.element(primaryChat).toBeVisible();
  await expect.element(feishuChat).toBeVisible();
  const emptyChat = botSection.getByRole("link", { name: "New chat", exact: true });
  await expect.element(emptyChat).toBeVisible();
  await expect.element(botSection.getByRole("link", { name: /^Working chat/ })).toBeVisible();
  const showOlder = botSection.getByRole("button", { name: "Show 2 older" });
  const hideOlder = botSection.getByRole("button", { name: "Hide older" });
  const quietChat = botSection.getByRole("link", { name: "Quiet chat", exact: true });
  await expect.element(quietChat).not.toBeInTheDocument();
  await expect.element(showOlder).toHaveAttribute("aria-expanded", "false");
  await showOlder.click();
  await expect.element(hideOlder).toHaveAttribute("aria-expanded", "true");
  await expect.element(quietChat).toBeVisible();
  await hideOlder.click();
  await expect.element(quietChat).not.toBeInTheDocument();
  update({ primaryThreadId: ThreadId.make("empty-bot-chat") });
  await expect.element(primaryChat).toBeVisible();
  update({ primaryThreadId: threadId });
  await expect.element(emptyChat).toBeVisible();
  await expect.element(primaryChat.getByRole("time", { includeHidden: true })).toBeVisible();
  await botRow.click();
  await expect.element(botRow).toHaveAttribute("aria-expanded", "false");
  await expect.element(primaryChat).not.toBeInTheDocument();
  await expect.element(feishuChat).not.toBeInTheDocument();
  expect(router.state.location.pathname).toBe("/bots");
  await botRow.click();
  await expect.element(feishuChat).toBeVisible();
  await primaryChat.click();
  await vi.waitFor(() => expect(router.state.location.pathname).toMatch(/\/bot-thread$/));
  await expect.element(primaryChat).toHaveAttribute("aria-current", "true");
  await botRow.click();
  await expect.element(primaryChat).not.toBeInTheDocument();
  await router.navigate({
    to: "/$environmentId/$threadId",
    params: { environmentId: ENVIRONMENT_ID, threadId: feishuThread.id },
  });
  await expect.element(feishuChat).toHaveAttribute("aria-current", "true");
  await primaryChat.click();
  await expect
    .element(sidebar.getByRole("button", { name: /^Bot chat: Thread bot-thread/ }))
    .not.toBeInTheDocument();
  await expect.element(sidebar.getByRole("link", { name: "Manage bots" })).toBeVisible();
  await expect.element(workspace.getByText("Check sources", { exact: true })).toBeVisible();
  await workspace.getByRole("button", { name: "Edit soul & memory" }).click();
  await expect
    .element(inspector.getByRole("textbox", { name: "SOUL.md" }))
    .toHaveValue("Check sources");
  await page.viewport(390, 844);
  await expect.element(inspector.getByRole("textbox", { name: "SOUL.md" })).toBeVisible();
  await inspector.getByRole("button", { name: "Close", exact: true }).click();
  await page.viewport(1400, 900);
  await workspace.getByRole("button", { name: "Research", exact: true }).click();
  await inspector.getByRole("button", { name: "Live threads & workers" }).click();
  await expect.element(inspector.getByRole("link", { name: "Check citations" })).toBeVisible();
  await inspector.getByRole("button", { name: "Close", exact: true }).click();
  expect(router.state.location.pathname).toMatch(/\/bot-thread$/);
  const composer = page.getByTestId("composer-editor");
  await userEvent.type(composer, "Ask @rese");
  await page.getByRole("option", { name: /Research.*Bot/ }).click();
  await expect.element(composer).toHaveTextContent("Ask bot:research--bot-1");
  await userEvent.type(composer, "to check citations.");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({
        type: "message.dispatch",
        threadId,
        text: "Ask bot:research--bot-1 to check citations.",
        titleSeed: "Ask bot:research--bot-1 to check citations.",
      }),
    ),
  );

  await router.navigate({ to: "/bots" });
  await botCard.click();
  await screen.getByRole("button", { name: "New chat", exact: true }).click();
  await vi.waitFor(() => expect(router.state.location.pathname).toMatch(/\/new-bot-thread$/));

  await router.navigate({ to: "/bots" });
  await botCard.click();
  await workspace.getByRole("button", { name: "Live threads & workers" }).click();
  await screen.getByRole("link", { name: "Check citations" }).click();
  await vi.waitFor(() => expect(router.state.location.pathname).toMatch(/\/worker-thread$/));

  await router.navigate({ to: "/bots" });
  await page.viewport(390, 844);
  await botCard.click();
  await workspace.getByRole("button", { name: "Bot actions" }).click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await page.getByRole("button", { name: "Delete bot" }).click();
  await expect.element(screen.getByText("No bots yet")).toBeVisible();
  await page.viewport(1400, 900);
  await router.navigate({ to: "/" });
  await sidebar.getByRole("button", { name: "New bot", exact: true }).click();
  await expect.element(botName).toHaveFocus();
  await createDialog.getByRole("button", { name: "Cancel", exact: true }).click();
  openCommandPalette({ query: "new bot" });
  await page.getByRole("option", { name: "New bot", exact: true }).click();
  await botName.fill("Release helper");
  await createDialog.getByRole("button", { name: "Create & open chat" }).click();
  await vi.waitFor(() => expect(router.state.location.pathname).toMatch(/\/bot-thread$/));
  await expect
    .element(workspace.getByRole("button", { name: "Release helper", exact: true }))
    .toBeVisible();
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: date,
    language: "zh",
  });
  using _language = {
    [Symbol.dispose]() {
      __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, onboardingCompletedAt: date });
      window.dispatchEvent(new Event("languagechange"));
    },
  };
  startI18n();
  await whenLocaleReady();
  await expect
    .element(screen.getByRole("navigation").getByText("会话", { exact: true }))
    .toBeVisible();
});

it("configures the Linear channel and opens its issue links from Automations", async () => {
  await page.viewport(1400, 900);
  const date = "2026-06-01T00:00:00.000Z";
  const id = BotId.make("linear-bot");
  const threadId = ThreadId.make("linear-issue-thread");
  const bot: BotDetail = {
    id,
    name: "Research",
    slug: "linear-bot",
    defaultProjectId: PROJECT_ID,
    modelSelection: null,
    runtimeMode: null,
    interactionMode: null,
    primaryThreadId: null,
    archivedAt: null,
    createdAt: date,
    updatedAt: date,
    soulMarkdown: "",
    memoryMarkdown: "",
    memoryUpdatedAt: null,
    memoryRevisions: [],
  };
  using _environment = installFakeEnvironment([{ ...threadWithHistory(threadId, 0), botId: id }], {
    acceptCommands: true,
  });
  using _live = answerRpc(WS_METHODS.botsSubscribe, () =>
    Stream.make({ type: "snapshot", bots: [bot] }),
  );
  using _get = answerRpc(WS_METHODS.botsGet, () => Effect.succeed({ bot }));
  using _feishu = answerRpc(WS_METHODS.botsFeishuGet, () => Effect.succeed({ config: null }));
  using _waits = answerRpc(WS_METHODS.botsListWaits, () => Effect.succeed({ waits: [] }));
  using _items = answerRpc(WS_METHODS.botsListItems, () => Effect.succeed({ items: [] }));
  const linearWebhook = {
    path: "/api/hooks/bot-linear%3Alinear-bot/linear-token",
    url: "https://hooks.example.test/bot-linear%3Alinear-bot/linear-token",
  };
  let linear: BotLinearConfig | null = null;
  const saveLinear = vi.fn((input: BotLinearUpsertInput) => {
    linear = {
      botId: input.botId,
      enabled: input.enabled,
      hasApiKey: Boolean(input.apiKey) || Boolean(linear?.hasApiKey),
      hasSigningSecret: Boolean(input.signingSecret) || Boolean(linear?.hasSigningSecret),
      triggerMention: input.triggerMention ?? true,
      mentionHandle: input.mentionHandle ?? "",
      triggerLabel: input.triggerLabel ?? null,
      triggerOnIssueCreated: input.triggerOnIssueCreated ?? false,
      triggerOnAssigned: input.triggerOnAssigned ?? false,
      triggerOnStateChanged: input.triggerOnStateChanged ?? false,
      whoCanAskMode: input.whoCanAskMode ?? "everyone",
      teamKeys: input.teamKeys ?? [],
      allowedActorIds: input.allowedActorIds ?? [],
      viewerId: null,
      viewerName: null,
      viewerEmail: null,
      orgName: null,
      webhook: linearWebhook,
      lastEventAt: null,
      lastError: null,
      createdAt: date,
      updatedAt: date,
    };
    return { config: linear };
  });
  using _linearGet = answerRpc(WS_METHODS.botsLinearGet, () => Effect.succeed({ config: linear }));
  using _linearSave = answerRpc(WS_METHODS.botsLinearUpsert, (input: BotLinearUpsertInput) =>
    Effect.sync(() => saveLinear(input)),
  );
  using _linearTest = answerRpc(WS_METHODS.botsLinearTestConnection, () =>
    Effect.sync(() => {
      if (linear === null) throw new Error("Linear must be configured before testing it");
      const identity = {
        viewerId: "viewer",
        viewerName: "Maya",
        viewerEmail: "maya@example.com",
        orgName: "Acme",
      };
      linear = { ...linear, ...identity };
      return { ok: true, ...identity, error: null };
    }),
  );
  using _linearBindings = answerRpc(WS_METHODS.botsLinearListBindings, () =>
    Effect.succeed({
      bindings: [
        {
          botId: id,
          issueId: "linear-issue",
          issueIdentifier: "ENG-17",
          issueTitle: "Fix onboarding",
          issueUrl: "https://linear.app/acme/issue/ENG-17",
          threadId: threadId,
          lastActorId: "actor_maya",
          lastActorName: "Maya",
          updatedAt: date,
        },
      ],
    }),
  );
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, onboardingCompletedAt: date });
  const router = getRouter(
    createMemoryHistory({
      initialEntries: [`/bots?env=${ENVIRONMENT_ID}&bot=${id}&tab=automations`],
    }),
  );
  await router.load();
  // The app root brings its own router.
  await using screen = await render(<AppRoot router={router} />, { router: false });
  const workspace = screen.getByRole("main");
  const linearCard = workspace.getByRole("region", { name: "Linear", exact: true });
  await linearCard.getByRole("button", { name: "Linear", exact: true }).click();
  await linearCard.getByLabelText("Webhook signing secret").fill("test-signing-secret");
  await linearCard.getByRole("textbox", { name: "Mention handle" }).fill("research");
  await linearCard.getByRole("textbox", { name: "Label trigger" }).fill("bot:research");
  await linearCard.getByRole("switch", { name: "New issues" }).click();
  await linearCard.getByRole("switch", { name: "Assignee changes" }).click();
  await linearCard.getByRole("switch", { name: "State changes" }).click();
  await linearCard.getByRole("textbox", { name: "Team keys" }).fill("ENG, Design");
  await linearCard.getByRole("button", { name: "Save Linear channel" }).click();
  await expect
    .element(linearCard.getByRole("textbox", { name: "Webhook URL" }))
    .toHaveValue(linearWebhook.url);
  expect(saveLinear).toHaveBeenCalledWith(
    expect.objectContaining({
      botId: id,
      signingSecret: "test-signing-secret",
      mentionHandle: "research",
      triggerLabel: "bot:research",
      triggerOnIssueCreated: true,
      triggerOnAssigned: true,
      triggerOnStateChanged: true,
      teamKeys: ["eng", "design"],
    }),
  );
  await expect.element(linearCard.getByLabelText("Webhook signing secret")).toHaveValue("");
  await linearCard.getByRole("button", { name: "Test connection" }).click();
  await expect.element(linearCard.getByText("Verified as Maya in Acme.")).toBeVisible();
  await linearCard.getByRole("combobox", { name: "Who can ask" }).click();
  await page.getByRole("option", { name: "Only allowed Linear users" }).click();
  await linearCard.getByRole("button", { name: "Add Maya" }).click();
  await linearCard.getByRole("button", { name: "Save Linear channel" }).click();
  expect(saveLinear).toHaveBeenLastCalledWith(
    expect.objectContaining({
      whoCanAskMode: "allowlist",
      allowedActorIds: ["actor_maya"],
    }),
  );
  await page.viewport(390, 844);
  await expect
    .element(linearCard.getByRole("link", { name: "ENG-17: Fix onboarding" }))
    .toHaveAttribute("href", expect.stringContaining(`/${threadId}`));
  await expect
    .element(linearCard.getByRole("link", { name: "Open in Linear" }))
    .toHaveAttribute("href", "https://linear.app/acme/issue/ENG-17");
  await page.viewport(1400, 900);
  await linearCard.getByRole("button", { name: "Linear", exact: true }).click();
});

it("browses Bot Home, edits and deletes files, and opens topics from Identity", async () => {
  await page.viewport(390, 844);
  const id = BotId.make("file-bot");
  const updatedAt = "2026-06-01T00:00:00.000Z";
  const homePath = "/home/user/.t3/bots/file-bot";
  const bot: BotDetail = {
    id,
    name: "File Bot",
    slug: "file-bot",
    defaultProjectId: null,
    modelSelection: null,
    runtimeMode: null,
    interactionMode: null,
    primaryThreadId: null,
    createdAt: updatedAt,
    updatedAt,
    archivedAt: null,
    soulMarkdown: "",
    memoryMarkdown: "",
    memoryUpdatedAt: null,
    memoryRevisions: [],
    homePath,
    firstRunCompletedAt: null,
  };
  const records = new Map<string, string>([["memory:preferences.md", "Use UTC."]]);
  const entry = (
    scope: BotFileEntry["scope"],
    relativePath: string,
    content: string,
    isDirectory = false,
  ): BotFileEntry => ({
    scope,
    relativePath,
    name: relativePath.split("/").at(-1)!,
    isDirectory,
    bytes: content.length,
    updatedAt,
  });
  using _environment = installFakeEnvironment([], { acceptCommands: true });
  using _live = answerRpc(WS_METHODS.botsSubscribe, () =>
    Stream.concat(
      Stream.make({ type: "snapshot", bots: [bot] } satisfies BotSubscribeEvent),
      Stream.never,
    ),
  );
  using _get = answerRpc(WS_METHODS.botsGet, () => Effect.succeed({ bot }));
  using _files = answerRpc(
    WS_METHODS.botsListFiles,
    ({ scope = "files", subpath }: BotListFilesInput) =>
      Effect.sync(() => ({
        homePath,
        entries:
          scope === "files" && !subpath
            ? [
                entry(scope, "drafts", "", true),
                entry(scope, "memory", "", true),
                entry(scope, "SOUL.md", ""),
                entry(scope, "MEMORY.md", ""),
              ]
            : [...records].flatMap(([key, content]) => {
                const prefix = subpath ? `${scope}:${subpath}/` : `${scope}:`;
                return key.startsWith(prefix)
                  ? [entry(scope, key.slice(scope.length + 1), content)]
                  : [];
              }),
      })),
  );
  using _read = answerRpc(WS_METHODS.botsReadFile, ({ scope, relativePath }: BotReadFileInput) =>
    Effect.sync(() => {
      const content = records.get(`${scope}:${relativePath}`) ?? "";
      return { content, entry: entry(scope, relativePath, content) };
    }),
  );
  using _write = answerRpc(
    WS_METHODS.botsWriteFile,
    ({ scope, relativePath, content }: BotWriteFileInput) =>
      Effect.sync(() => {
        records.set(`${scope}:${relativePath}`, content);
        return { entry: entry(scope, relativePath, content) };
      }),
  );
  using _delete = answerRpc(
    WS_METHODS.botsDeleteFile,
    ({ scope, relativePath }: BotDeleteFileInput) =>
      Effect.sync(() => {
        records.delete(`${scope}:${relativePath}`);
        return { relativePath };
      }),
  );
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, onboardingCompletedAt: updatedAt });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/bots?env=${ENVIRONMENT_ID}&bot=${id}&tab=files`] }),
  );
  await router.load();
  await using screen = await render(<AppRoot router={router} />, { router: false });
  const workspace = screen.getByRole("main");
  await expect.element(workspace.getByText(homePath)).toBeVisible();
  await workspace.getByRole("button", { name: "drafts", exact: true }).click();
  await expect.element(workspace.getByText("No files here")).toBeVisible();
  await workspace.getByRole("button", { name: "New file", exact: true }).click();
  await workspace.getByRole("textbox", { name: "File name" }).fill("plan.txt");
  const contents = workspace.getByRole("textbox", { name: "File contents" });
  await contents.fill("First draft");
  await workspace.getByRole("button", { name: "Save file", exact: true }).click();
  const plan = workspace.getByRole("button", { name: "plan.txt", exact: true });
  await plan.click();
  await expect.element(contents).toHaveValue("First draft");
  await contents.fill("Revised");
  await workspace.getByRole("button", { name: "Save file", exact: true }).click();
  await expect.element(contents).not.toBeInTheDocument();
  await plan.click();
  await expect.element(contents).toHaveValue("Revised");
  await workspace.getByRole("button", { name: "Delete file", exact: true }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Delete file", exact: true })
    .click();
  await expect.element(plan).not.toBeInTheDocument();
  await page.viewport(1400, 900);
  await workspace.getByRole("button", { name: "Identity", exact: true }).click();
  await expect.element(workspace.getByText("Topic memory files")).toBeVisible();
  await expect.element(workspace.getByText("Files: 1", { exact: true })).toBeVisible();
  await workspace.getByRole("button", { name: "preferences.md", exact: true }).click();
  await expect.element(contents).toHaveValue("Use UTC.");
  expect(router.state.location.search).toMatchObject({ tab: "files" });
});

it("tracks an item from creation through owner reply, snooze, and reopening", async () => {
  await page.viewport(1400, 900);
  const id = BotId.make("items-bot");
  const date = "2026-12-01T00:00:00.000Z";
  let bot: BotDetail = {
    id,
    name: "Research",
    slug: "research",
    defaultProjectId: PROJECT_ID,
    modelSelection: null,
    runtimeMode: null,
    interactionMode: null,
    primaryThreadId: null,
    archivedAt: null,
    createdAt: date,
    updatedAt: date,
    soulMarkdown: "",
    memoryMarkdown: "",
    memoryUpdatedAt: null,
    memoryRevisions: [],
  };
  using _environment = installFakeEnvironment([], { acceptCommands: true });
  using _live = answerRpc(WS_METHODS.botsSubscribe, () =>
    Stream.make({ type: "snapshot", bots: [bot] } satisfies BotSubscribeEvent),
  );
  using _get = answerRpc(WS_METHODS.botsGet, () => Effect.succeed({ bot }));
  using _upsert = answerRpc(WS_METHODS.botsUpsert, (input: Partial<BotDetail>) =>
    Effect.sync(() => {
      bot = { ...bot, ...input };
      return { bot };
    }),
  );
  let tracked: BotTrackedItemDetail | null = null;
  using _tracked = answerRpc(WS_METHODS.botsListTrackedItems, () =>
    Effect.succeed({ items: tracked === null ? [] : [tracked.item] }),
  );
  using _trackedDetail = answerRpc(WS_METHODS.botsGetTrackedItem, () => Effect.succeed(tracked));
  using _createItem = answerRpc(
    WS_METHODS.botsCreateTrackedItem,
    (input: typeof BotCreateTrackedItemInput.Type) =>
      Effect.sync(() => {
        tracked = {
          item: {
            id: "item-1",
            botId: id,
            number: 1,
            title: input.title,
            body: input.body ?? "",
            status: "in_progress",
            sourceThreadId: null,
            snoozedUntil: null,
            closedAt: null,
            isSnoozed: false,
            isStale: false,
            links: [],
            eventCount: 1,
            lastActivityAt: date,
            createdAt: date,
            updatedAt: date,
          },
          events: [
            {
              id: "created",
              itemId: "item-1",
              actor: "owner",
              kind: "created",
              body: "",
              createdAt: date,
            },
          ],
        };
        return tracked;
      }),
  );
  const commentItem = vi.fn((input: typeof BotCommentTrackedItemInput.Type) => {
    if (!tracked) throw new Error("Expected a tracked item");
    tracked = {
      item: { ...tracked.item, eventCount: 2 },
      events: [
        ...tracked.events,
        {
          id: "reply",
          itemId: input.itemId,
          actor: "owner",
          kind: "comment",
          body: input.body,
          createdAt: date,
        },
      ],
    };
    return tracked;
  });
  using _replyItem = answerRpc(
    WS_METHODS.botsCommentTrackedItem,
    (input: typeof BotCommentTrackedItemInput.Type) => Effect.sync(() => commentItem(input)),
  );
  using _snoozeItem = answerRpc(
    WS_METHODS.botsSnoozeTrackedItem,
    ({ snoozedUntil }: typeof BotSnoozeTrackedItemInput.Type) =>
      Effect.sync(() => {
        if (!tracked) throw new Error("Expected a tracked item");
        tracked = {
          ...tracked,
          item: { ...tracked.item, snoozedUntil, isSnoozed: snoozedUntil !== null },
        };
        return tracked;
      }),
  );
  using _closeItem = answerRpc(WS_METHODS.botsCloseTrackedItem, ({ closed }: { closed: boolean }) =>
    Effect.sync(() => {
      if (!tracked) throw new Error("Expected a tracked item");
      tracked = {
        ...tracked,
        item: {
          ...tracked.item,
          closedAt: closed ? date : null,
          status: closed ? "done" : "in_progress",
        },
      };
      return tracked;
    }),
  );
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, onboardingCompletedAt: date });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/bots?env=${ENVIRONMENT_ID}&bot=${id}`] }),
  );
  await router.load();
  // The app root brings its own router.
  await using screen = await render(<AppRoot router={router} />, { router: false });
  const workspace = screen.getByRole("main");
  await workspace.getByRole("button", { name: "Settings", exact: true }).click();
  await workspace.getByRole("combobox", { name: "Mark items stale after" }).click();
  await page.getByRole("option", { name: "14 days", exact: true }).click();
  await workspace.getByRole("button", { name: "Save memory settings" }).click();
  await expect.poll(() => bot.itemsStaleDays).toBe(14);
  await workspace.getByRole("button", { name: "Items", exact: true }).click();
  await page.viewport(390, 844);
  await workspace.getByRole("button", { name: "New item", exact: true }).click();
  await workspace.getByRole("textbox", { name: "Item title" }).fill("Review the brief");
  await workspace.getByRole("textbox", { name: "Item details" }).fill("Decide whether to send it.");
  await workspace.getByRole("button", { name: "Create item", exact: true }).click();
  await expect
    .element(workspace.getByRole("button", { name: /#1 Review the brief/ }))
    .toHaveAttribute("aria-expanded", "true");
  await workspace.getByRole("textbox", { name: "Owner reply" }).fill("Please send it.");
  await workspace.getByRole("button", { name: "Reply & wake bot" }).click();
  await expect.element(workspace.getByText("Please send it.", { exact: true })).toBeVisible();
  expect(commentItem).toHaveBeenCalledWith({
    botId: id,
    itemId: "item-1",
    body: "Please send it.",
    wakeBot: true,
  });
  await workspace.getByRole("button", { name: "Snooze", exact: true }).click();
  await page.getByRole("menuitem", { name: "1 hour", exact: true }).click();
  await workspace.getByRole("button", { name: "Unsnooze", exact: true }).click();
  await expect
    .element(workspace.getByRole("button", { name: "Snooze", exact: true }))
    .toBeVisible();
  await workspace.getByRole("button", { name: "Close item", exact: true }).click();
  await workspace.getByRole("button", { name: "Reopen item", exact: true }).click();
  await expect
    .element(workspace.getByRole("button", { name: "Close item", exact: true }))
    .toBeVisible();
  await page.viewport(1400, 900);
});

it("saves and resets Bot tool switches in the Settings tab", async () => {
  await page.viewport(1400, 900);
  const timestamp = "2026-06-01T00:00:00.000Z";
  const id = BotId.make("tool-bot");
  let bot: BotDetail = {
    id,
    name: "Tool Bot",
    slug: "tool-bot",
    defaultProjectId: PROJECT_ID,
    modelSelection: null,
    runtimeMode: null,
    interactionMode: null,
    primaryThreadId: null,
    archivedAt: null,
    createdAt: timestamp,
    updatedAt: timestamp,
    soulMarkdown: "",
    memoryMarkdown: "",
    memoryUpdatedAt: null,
    memoryRevisions: [],
  };
  using _environment = installFakeEnvironment([], { acceptCommands: true });
  using _live = answerRpc(WS_METHODS.botsSubscribe, () =>
    Stream.make({ type: "snapshot", bots: [bot] } satisfies BotSubscribeEvent),
  );
  using _get = answerRpc(WS_METHODS.botsGet, () => Effect.succeed({ bot }));
  using _upsert = answerRpc(WS_METHODS.botsUpsert, (input: Partial<BotDetail>) =>
    Effect.sync(() => {
      bot = { ...bot, ...input };
      return { bot };
    }),
  );
  using _items = answerRpc(WS_METHODS.botsListItems, () => Effect.succeed({ items: [] }));
  const listTools = vi.fn((_input: AgentToolsListInput) => ({
    mcpServers: [
      {
        name: "tracker",
        summary: "tracker-mcp",
        transport: "stdio" as const,
        definedBy: "settings" as const,
        settingsEnabled: true,
        enabled: bot.toolOverrides?.mcpServers?.tracker ?? true,
      },
    ],
    skills: [
      {
        name: "review",
        providers: [ProviderInstanceId.make("codex")],
        settingsEnabled: true,
        enabled: bot.toolOverrides?.skills?.review ?? true,
      },
    ],
  }));
  using _tools = answerRpc(WS_METHODS.toolsList, (input: AgentToolsListInput) =>
    Effect.sync(() => listTools(input)),
  );
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, onboardingCompletedAt: timestamp });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/bots?env=${ENVIRONMENT_ID}&bot=${id}`] }),
  );
  await router.load();
  // The app root brings its own router.
  await using screen = await render(<AppRoot router={router} />, { router: false });

  const workspace = screen.getByRole("main");
  await workspace.getByRole("button", { name: "Settings", exact: true }).click();
  const trackerSwitch = workspace.getByRole("switch", { name: "tracker" });
  const reviewSwitch = workspace.getByRole("switch", { name: "review" });
  await expect.element(trackerSwitch).toBeChecked();
  expect(listTools).toHaveBeenCalledWith({ botId: id, projectId: PROJECT_ID });
  await trackerSwitch.click();
  await expect.element(trackerSwitch).not.toBeChecked();
  await reviewSwitch.click();
  await expect.element(reviewSwitch).not.toBeChecked();
  expect(bot.toolOverrides).toEqual({ mcpServers: { tracker: false }, skills: { review: false } });
  await page.viewport(390, 844);
  await workspace.getByRole("button", { name: "Reset tracker" }).click();
  await expect.element(trackerSwitch).toBeChecked();
  await workspace.getByRole("button", { name: "Reset review" }).click();
  await expect.element(reviewSwitch).toBeChecked();
  expect(bot.toolOverrides).toBeNull();
});
