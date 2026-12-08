import {
  BotId,
  NodeId,
  ProjectId,
  ThreadId,
  type BotDetail,
  type BotFileEntry,
  type BotWriteFileInput,
  type BotDeleteFileInput,
  type BotFeishuConfig,
  type BotLinearConfig,
  type BotItemSummary,
  type BotTrackedItemSummary,
  type BotThreadSummary,
  type BotUpsertInput,
  type BotWaitSummary,
} from "@t3tools/contracts";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const {
  Children,
  createThread,
  selectDetail,
  saveProfile,
  saveFeishu,
  saveLinear,
  unarchiveThread,
  refreshChats,
  writeFile,
  deleteFile,
  replyItem,
  cancelWait,
} = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => children,
  createThread: vi.fn(),
  selectDetail: vi.fn(),
  saveProfile: vi.fn(),
  saveFeishu: vi.fn(),
  saveLinear: vi.fn(),
  unarchiveThread: vi.fn(),
  refreshChats: vi.fn(),
  writeFile: vi.fn(),
  deleteFile: vi.fn(),
  replyItem: vi.fn(),
  cancelWait: vi.fn(),
}));

const timestamp = "2026-12-01T00:00:00.000Z";
const bot: BotDetail = {
  id: BotId.make("bot"),
  name: "Research",
  icon: { kind: "monogram", text: "RS", color: "blue" },
  slug: "research",
  defaultProjectId: null,
  modelSelection: null,
  runtimeMode: null,
  interactionMode: null,
  primaryThreadId: ThreadId.make("primary"),
  archivedAt: null,
  createdAt: timestamp,
  updatedAt: timestamp,
  soulMarkdown: "",
  memoryMarkdown: "",
  memoryUpdatedAt: null,
  memoryRevisions: [],
};
const worker: BotItemSummary = {
  id: "worker:worker",
  kind: "worker",
  bucket: "in_progress",
  taskId: NodeId.make("worker"),
  title: "Local worker",
  threadId: ThreadId.make("child"),
  remoteEnvironmentId: null,
  status: "running",
  branch: null,
  worktreePath: null,
  updatedAt: timestamp,
  pendingRequestKind: null,
  hasProposedPlan: false,
  pullRequests: [],
};
const trackedItem: BotTrackedItemSummary = {
  id: "tracked-1",
  botId: bot.id,
  number: 1,
  title: "Review the brief",
  body: "",
  status: "needs_you",
  sourceThreadId: null,
  snoozedUntil: null,
  closedAt: null,
  isSnoozed: false,
  isStale: false,
  links: [],
  eventCount: 0,
  lastActivityAt: timestamp,
  createdAt: timestamp,
  updatedAt: timestamp,
};
const activeWait: BotWaitSummary = {
  id: "wait-1",
  botId: bot.id,
  threadId: ThreadId.make("primary"),
  itemId: trackedItem.id,
  itemNumber: trackedItem.number,
  kind: "timer",
  label: "Finish the check",
  prompt: "Check the review.",
  prUrl: null,
  wakeAt: timestamp,
  status: "waiting",
  outcomeSummary: null,
  createdAt: timestamp,
  updatedAt: timestamp,
  endedAt: null,
};
const archivedChat: BotThreadSummary = {
  id: ThreadId.make("archived-chat"),
  projectId: ProjectId.make("project"),
  title: "Archived conversation",
  status: "completed",
  isPrimary: false,
  readOnly: false,
  settled: true,
  latestMessageExcerpt: "An old conversation",
  archivedAt: timestamp,
  createdAt: timestamp,
  updatedAt: timestamp,
};
const feishu: BotFeishuConfig = {
  botId: bot.id,
  appId: "cli_test",
  domain: "lark",
  enabled: true,
  dmThreadMode: "per_chat",
  requireMentionInGroup: true,
  hasAppSecret: true,
  hasEncryptKey: false,
  hasVerificationToken: false,
  botOpenId: "ou_test",
  botAppName: "Research",
  lastEventAt: null,
  lastError: null,
  webhook: { path: "/api/hooks/id/token", url: null },
  createdAt: timestamp,
  updatedAt: timestamp,
};
const linear: BotLinearConfig = {
  botId: bot.id,
  enabled: true,
  hasApiKey: false,
  hasSigningSecret: true,
  triggerMention: true,
  mentionHandle: "",
  triggerLabel: null,
  triggerOnIssueCreated: false,
  triggerOnAssigned: false,
  triggerOnStateChanged: false,
  whoCanAskMode: "everyone",
  allowedActorIds: [],
  teamKeys: [],
  viewerId: "viewer",
  viewerName: "Maya",
  viewerEmail: "maya@example.com",
  orgName: "Acme",
  webhook: {
    path: "/api/hooks/bot-linear%3Abot/token",
    url: "https://hooks.example.test/linear/token",
  },
  lastEventAt: null,
  lastError: null,
  createdAt: timestamp,
  updatedAt: timestamp,
};

vi.mock("react-native", () => ({
  View: Children,
  Pressable: (props: {
    accessibilityLabel?: string;
    onPress: () => void;
    children?: ReactNode;
  }) => <button onClick={props.onPress}>{props.accessibilityLabel ?? props.children}</button>,
}));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({}) }));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => true }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: Children,
  AppTextInput: (props: {
    accessibilityLabel: string;
    value: string;
    multiline?: boolean;
    onChangeText: (text: string) => void;
  }) => {
    const Control = props.multiline ? "textarea" : "input";
    return (
      <Control
        aria-label={props.accessibilityLabel}
        value={props.value}
        onInput={(event) => props.onChangeText(event.currentTarget.value)}
        readOnly
      />
    );
  },
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/Button", () => ({
  Button: (props: { label: string; onPress: () => void; disabled?: boolean }) => (
    <button disabled={props.disabled} onClick={props.onPress}>
      {props.label}
    </button>
  ),
}));
vi.mock("../../components/ui/Chip", () => ({
  Chip: ({ label, onPress }: { label: string; onPress?: () => void }) =>
    onPress ? <button onClick={onPress}>{label}</button> : <span>{label}</span>,
}));
vi.mock("../../components/ui/ThemedSwitch", () => ({
  ThemedSwitch: (props: {
    accessibilityLabel: string;
    value: boolean;
    onValueChange: (value: boolean) => void;
  }) => (
    <button onClick={() => props.onValueChange(!props.value)}>{props.accessibilityLabel}</button>
  ),
}));
vi.mock("../settings/settings-navigation", () => ({ openSettings: vi.fn() }));
vi.mock("../settings/scheduledTaskDraft", () => ({ scheduledTaskDefaultModel: () => null }));
vi.mock("../../state/entities", () => ({
  useProjects: () => [],
  useEnvironmentServerConfig: () => null,
}));
vi.mock("../../components/ui/Dialog", () => ({
  confirm: ({ onConfirm }: { onConfirm: () => void }) => onConfirm(),
}));
vi.mock("../../lib/copyTextWithHaptic", () => ({ tryCopyTextWithHaptic: vi.fn() }));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: Children }));
vi.mock("../settings/components/SettingsScreen", () => ({ SettingsScreen: Children }));
vi.mock("../settings/components/SettingsSection", () => ({ SettingsSection: Children }));
vi.mock("../layout/workspace/useSelectWorkspaceDetail", () => ({
  useSelectWorkspaceDetail: () => selectDetail,
}));
vi.mock("./useOpenBotChat", () => ({ useOpenBotChat: () => vi.fn() }));
vi.mock("../../state/session", () => ({
  useEnvironmentScope: () => true,
  usePreparedConnection: () => ({ _tag: "None" }),
}));
vi.mock("../../state/threads", () => ({
  threadEnvironment: { unarchive: { run: unarchiveThread } },
}));
vi.mock("../../state/server", () => {
  const permission = { permissionAtom: () => null };
  return {
    serverEnvironment: {
      botDetail: () => "detail",
      botFiles: ({ input }: { input: { scope: string } }) => `files:${input.scope}`,
      botFile: () => "topic-file",
      botsWriteFile: { ...permission, run: writeFile },
      botsDeleteFile: { ...permission, run: deleteFile },
      toolsList: () => "tools",
      botItems: () => "items",
      botWaits: () => "waits",
      botsCancelWait: { ...permission, run: cancelWait },
      botTrackedItems: () => "tracked",
      botTrackedItemDetail: () => "tracked-detail",
      botsCreateTrackedItem: permission,
      botsCommentTrackedItem: { ...permission, run: replyItem },
      botsSnoozeTrackedItem: permission,
      botsCloseTrackedItem: permission,
      botThreads: () => "chats",
      botFeishuConfig: () => "feishu",
      botFeishuBindings: () => "feishu-bindings",
      botsFeishuUpsert: { ...permission, run: saveFeishu },
      botsFeishuDelete: permission,
      botsFeishuTestConnection: permission,
      botsFeishuRotateWebhookToken: permission,
      botLinearConfig: () => "linear",
      botLinearBindings: () => "linear-bindings",
      botsLinearUpsert: { ...permission, run: saveLinear },
      botsLinearDelete: permission,
      botsLinearTestConnection: permission,
      botsLinearRotateWebhookToken: permission,
      scheduledTasksLive: () => "schedules",
      botsCreateThread: { ...permission, run: createThread },
      botsUpsert: { ...permission, run: saveProfile },
      upsertScheduledTask: permission,
      botsSetArchived: permission,
      botsDelete: permission,
      botsOpenPrimaryThread: permission,
      botsUpdateMemory: permission,
      botsRestoreMemory: permission,
      botsTidyMemory: permission,
    },
  };
});
const topicEntry: BotFileEntry = {
  scope: "memory",
  relativePath: "preferences.md",
  name: "preferences.md",
  isDirectory: false,
  bytes: 3,
  updatedAt: timestamp,
};
const fileEntries = new Map<string, string>();
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: (query: string) => {
    if (query === "linear") return { data: { config: linear }, error: null };
    if (query === "linear-bindings")
      return {
        data: {
          bindings: [
            {
              issueId: "linear-issue",
              issueIdentifier: "ENG-17",
              issueTitle: "Fix onboarding",
              issueUrl: "https://linear.app/acme/issue/ENG-17",
              threadId: "linear-thread",
              lastActorId: "maya-id",
              lastActorName: "Maya",
            },
          ],
        },
        error: null,
      };
    const lastSave: BotUpsertInput | undefined = saveProfile.mock.lastCall?.[0]?.input;
    const toolOverrides = lastSave?.toolOverrides;
    return {
      refresh: query === "chats" ? refreshChats : undefined,
      error: null,
      data:
        query === "waits"
          ? { waits: cancelWait.mock.lastCall ? [] : [activeWait] }
          : query === "detail"
            ? { bot: { ...bot, toolOverrides: toolOverrides ?? undefined } }
            : query === "files:files" || query === "files:memory"
              ? {
                  homePath: "/bots/bot/files",
                  entries:
                    query === "files:memory"
                      ? [...fileEntries].map(([name, content]) => ({
                          ...topicEntry,
                          relativePath: name,
                          name,
                          bytes: content.length,
                        }))
                      : [],
                }
              : query === "topic-file"
                ? { entry: topicEntry, content: fileEntries.get(topicEntry.relativePath) }
                : query === "tools"
                  ? {
                      mcpServers: [
                        {
                          name: "tracker",
                          summary: "tracker-mcp",
                          transport: "stdio",
                          definedBy: "settings",
                          settingsEnabled: true,
                          enabled: toolOverrides?.mcpServers?.tracker ?? true,
                        },
                      ],
                      skills: [],
                    }
                  : query === "chats"
                    ? { threads: [archivedChat] }
                    : query === "items"
                      ? { items: [worker] }
                      : query === "feishu"
                        ? { config: feishu }
                        : query === "feishu-bindings"
                          ? {
                              bindings: [
                                {
                                  externalChatId: "oc_mobile",
                                  externalRootId: "",
                                  chatType: "group",
                                  threadId: "feishu-thread",
                                  lastSenderOpenId: "ou_mobile",
                                  updatedAt: timestamp,
                                },
                              ],
                            }
                          : query === "tracked"
                            ? { items: [trackedItem] }
                            : query === "tracked-detail"
                              ? {
                                  item: trackedItem,
                                  events:
                                    replyItem.mock.lastCall === undefined
                                      ? []
                                      : [
                                          {
                                            id: "reply",
                                            itemId: trackedItem.id,
                                            kind: "comment",
                                            actor: "owner",
                                            body: replyItem.mock.lastCall[0].input.body,
                                            createdAt: timestamp,
                                          },
                                        ],
                                }
                              : { tasks: [] },
    };
  },
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: { run?: typeof createThread }) => command.run,
}));

import { BotEditorScreen } from "./BotEditorScreen";

it("creates, edits and deletes a topic memory from the Bot Home section", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fileEntries.clear();
  writeFile.mockImplementation(async ({ input }: { input: BotWriteFileInput }) => {
    fileEntries.set(input.relativePath, input.content);
    return { _tag: "Success", value: { entry: topicEntry } };
  });
  deleteFile.mockImplementation(async ({ input }: { input: BotDeleteFileInput }) => {
    fileEntries.delete(input.relativePath);
    return { _tag: "Success", value: { relativePath: input.relativePath } };
  });
  const container = document.createElement("div");
  const root = createRoot(container);
  const press = (label: string) => {
    const button = [...container.querySelectorAll("button")].find(
      (item) => item.textContent === label,
    );
    if (!button) throw new Error(`Missing button: ${label}`);
    button.click();
  };
  const fill = (label: string, value: string) => {
    const input = container.querySelector<HTMLInputElement | HTMLTextAreaElement>(
      `[aria-label="${label}"]`,
    );
    if (!input) throw new Error(`Missing input: ${label}`);
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  try {
    act(() =>
      root.render(<BotEditorScreen route={{ params: { environmentId: "host", botId: bot.id } }} />),
    );
    act(() => press("Files & topic memories"));
    act(() => press("Topic memories"));
    expect(container.textContent).toContain("No files here");
    act(() => press("New file"));
    act(() => fill("File name", "preferences.md"));
    act(() => fill("File contents", "UTC"));
    await act(async () => press("Save file"));
    act(() => press("preferences.md"));
    expect(
      container.querySelector<HTMLTextAreaElement>('[aria-label="File contents"]')?.value,
    ).toBe("UTC");
    act(() => fill("File contents", "Use UTC"));
    await act(async () => press("Save file"));
    expect(writeFile).toHaveBeenLastCalledWith({
      environmentId: "host",
      input: { botId: bot.id, scope: "memory", relativePath: "preferences.md", content: "Use UTC" },
    });
    act(() => press("preferences.md"));
    await act(async () => press("Delete file"));
    expect(deleteFile).toHaveBeenCalledWith({
      environmentId: "host",
      input: { botId: bot.id, scope: "memory", relativePath: "preferences.md" },
    });
    expect(container.textContent).toContain("No files here");
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("persists item preferences, replies, and navigates to Bot threads in its environment", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  selectDetail.mockClear();
  saveProfile.mockClear();
  replyItem.mockClear();
  replyItem.mockResolvedValue({ _tag: "Success" });
  cancelWait.mockClear();
  cancelWait.mockResolvedValue({ _tag: "Success" });
  createThread.mockResolvedValue({ _tag: "Success", value: { bot, threadId: "new-chat" } });
  unarchiveThread.mockResolvedValue({ _tag: "Success", value: undefined });
  saveProfile.mockResolvedValue({ _tag: "Success", value: { bot } });
  saveFeishu.mockResolvedValue({ _tag: "Success", value: { config: feishu } });
  saveLinear.mockResolvedValue({ _tag: "Success", value: { config: linear } });
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    act(() =>
      root.render(<BotEditorScreen route={{ params: { environmentId: "host", botId: bot.id } }} />),
    );
    expect(container.textContent).toContain("RS");
    const press = (label: string) => {
      const button = [...container.querySelectorAll("button")].find(
        (button) => button.textContent === label,
      );
      if (!button) throw new Error(`Missing button: ${label}`);
      button.click();
    };
    expect(container.textContent).toContain(activeWait.label);
    await act(async () => press("Cancel wait"));
    expect(cancelWait).toHaveBeenCalledWith({
      environmentId: "host",
      input: { botId: bot.id, waitId: activeWait.id },
    });
    expect(container.textContent).toContain("No active waits");
    act(() => press("Enabled"));
    act(() => press("Daily"));
    const timeInput = container.querySelector<HTMLInputElement>('input[aria-label="Daily time"]');
    if (!timeInput) throw new Error("Missing daily time input");
    act(() => {
      timeInput.value = "21:30";
      timeInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => press("Task completed"));
    act(() => press("Mute notifications"));
    act(() => press("14 days"));
    await act(async () => press("Save profile"));
    expect(saveProfile).toHaveBeenCalledWith({
      environmentId: "host",
      input: {
        botId: bot.id,
        name: bot.name,
        enabled: false,
        autoTidyMemoryEnabled: true,
        autoTidyMode: "daily",
        autoTidyTimeOfDay: "21:30",
        itemsStaleDays: 14,
        notifications: { muted: true, onNeedsPermission: true, onCompleted: false, onFailed: true },
      },
    });
    await act(async () => press("tracker"));
    expect(saveProfile).toHaveBeenLastCalledWith({
      environmentId: "host",
      input: { botId: bot.id, name: bot.name, toolOverrides: { mcpServers: { tracker: false } } },
    });
    act(() =>
      root.render(<BotEditorScreen route={{ params: { environmentId: "host", botId: bot.id } }} />),
    );
    await act(async () => press("Reset"));
    expect(saveProfile).toHaveBeenLastCalledWith({
      environmentId: "host",
      input: { botId: bot.id, name: bot.name, toolOverrides: null },
    });
    act(() => press("#1 Review the briefNeeds you"));
    const reply = container.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Owner reply"]',
    );
    if (!reply) throw new Error("Missing reply box");
    act(() => {
      reply.value = "Please send it.";
      reply.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => press("Reply & wake bot"));
    expect(replyItem).toHaveBeenCalledWith({
      environmentId: "host",
      input: { botId: bot.id, itemId: trackedItem.id, body: "Please send it.", wakeBot: true },
    });
    act(() => press("Manage Feishu channel"));
    act(() => press("Enable Feishu channel"));
    act(() => press("Only allowed users"));
    act(() => press("Add ou_mobile"));
    await act(async () => press("Save Feishu channel"));
    expect(saveFeishu).toHaveBeenCalledWith({
      environmentId: "host",
      input: {
        botId: bot.id,
        domain: "lark",
        appId: "cli_test",
        enabled: false,
        dmThreadMode: "per_chat",
        requireMentionInGroup: true,
        whoCanAskMode: "allowlist",
        allowedSenderOpenIds: ["ou_mobile"],
      },
    });
    act(() => {
      const link = [...container.querySelectorAll("button")].find((button) =>
        button.textContent?.includes("oc_mobile"),
      );
      if (!link) throw new Error("Missing Feishu chat link");
      link.click();
    });
    expect(selectDetail).toHaveBeenLastCalledWith({
      name: "Thread",
      params: { environmentId: "host", threadId: "feishu-thread" },
    });
    act(() => press("Manage Linear channel"));
    expect(container.textContent).toContain("Verified as Maya in Acme.");
    act(() => press("New issues"));
    act(() => press("Only allowed Linear users"));
    act(() => press("Add Maya"));
    await act(async () => press("Save Linear channel"));
    expect(saveLinear).toHaveBeenCalledWith({
      environmentId: "host",
      input: expect.objectContaining({
        botId: bot.id,
        triggerOnIssueCreated: true,
        whoCanAskMode: "allowlist",
        allowedActorIds: ["maya-id"],
      }),
    });
    act(() => press("ENG-17: Fix onboarding"));
    expect(selectDetail).toHaveBeenLastCalledWith({
      name: "Thread",
      params: { environmentId: "host", threadId: "linear-thread" },
    });
    act(() => press("Local worker"));
    expect(selectDetail).toHaveBeenLastCalledWith({
      name: "Thread",
      params: { environmentId: "host", threadId: worker.threadId },
    });
    act(() => press("Archived conversation"));
    expect(selectDetail).toHaveBeenLastCalledWith({
      name: "Thread",
      params: { environmentId: "host", threadId: archivedChat.id },
    });
    await act(async () => press("Unarchive"));
    expect(unarchiveThread).toHaveBeenCalledWith({
      environmentId: "host",
      input: { threadId: archivedChat.id },
    });
    expect(refreshChats).toHaveBeenCalledOnce();
    await act(async () => press("New chat"));
    expect(selectDetail).toHaveBeenLastCalledWith({
      name: "Thread",
      params: { environmentId: "host", threadId: "new-chat" },
    });
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
