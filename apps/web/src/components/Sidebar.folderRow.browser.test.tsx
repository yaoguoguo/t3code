import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { NodeId } from "@t3tools/contracts";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { AppRoot } from "~/AppRoot";
// The thread route loads ChatView lazily; its first transform would eat the test's timeout.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import {
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";

// The socket is the only fake layer.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

it("offers snooze on an active thread row inside a boring sidebar folder", async () => {
  await page.viewport(1400, 900);
  const thread = threadWithHistory("snoozable", 1);
  using _environment = installFakeEnvironment([thread]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    boringSidebarEnabled: true,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(createMemoryHistory({ initialEntries: ["/"] }));
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  const row = page.getByTestId("sidebar-row-folder").filter({ hasText: thread.title });
  await expect.element(row.getByRole("button", { name: "Settle thread" })).toBeInTheDocument();
  await expect.element(row.getByRole("button", { name: "Snooze thread" })).toBeInTheDocument();

  // Hovered, the actions keep the slot's height and the hidden status label takes no clicks.
  await userEvent.hover(row);
  const settle = row.getByRole("button", { name: "Settle thread" }).element();
  const label = settle.parentElement?.previousElementSibling;
  expect(label && getComputedStyle(label).pointerEvents).toBe("none");
  for (const name of ["Settle thread", "Snooze thread"]) {
    expect(row.getByRole("button", { name }).element().getBoundingClientRect().height).toBe(24);
  }
});

it.each(["folder", "card"] as const)(
  "keeps the %s header and subtasks in one card while navigating",
  async (variant) => {
    appAtomRegistry.reset();
    await page.viewport(1200, 800);
    const parent = threadWithHistory(`parent-${variant}`, 1);
    const child = { ...threadWithHistory(`child-${variant}`, 1), providerSubagentOf: parent.id };
    using _environment = installFakeEnvironment([
      {
        ...parent,
        subtaskAttention: [{ id: NodeId.make("native"), kind: "approval" }],
        subtasks: [
          {
            id: NodeId.make("running"),
            title: "Check upstream",
            status: "running",
            childThreadId: null,
          },
          {
            id: NodeId.make("failed"),
            title: "Build check",
            status: "failed",
            childThreadId: null,
          },
          {
            id: NodeId.make("finished"),
            title: "Verify release",
            status: "completed",
            childThreadId: child.id,
          },
          {
            id: NodeId.make("native"),
            title: "Inspect branch",
            status: "running",
            childThreadId: null,
            detail: "Checking branch rules",
          },
        ],
      },
      child,
    ]);
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      boringSidebarEnabled: variant === "folder",
      boringSidebarMultilineRows: true,
      onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    });
    // The default draft focuses its composer on mount, competing with sidebar keyboard input.
    const router = getRouter(createMemoryHistory({ initialEntries: ["/bots"] }));
    await router.load();
    await using screen = await render(<AppRoot router={router} />, { router: false });
    const toggle = screen.getByRole("button", { name: "4 subtasks", exact: true });
    await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle.element().parentElement?.closest("button, [role=button]")).toBeNull();
    toggle.element().focus();
    await expect.element(toggle).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.element(toggle).toHaveAttribute("aria-expanded", "true");
    await expect.element(screen.getByRole("button", { name: /Inspect branch/ })).toBeVisible();
    const native = screen.getByRole("button", { name: /Inspect branch/ });
    await expect.element(native.getByText("Approval")).toBeVisible();
    const colors = ["Approval", "Running", "Done", "Failed"].map(
      (status) =>
        getComputedStyle(
          screen
            .getByRole("listitem")
            .getByRole("button")
            .getByText(status, { exact: true })
            .first()
            .element(),
        ).color,
    );
    expect(new Set(colors).size).toBe(4);
    native.element().focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("dialog").getByText("Checking branch rules")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    toggle.element().focus();
    await userEvent.keyboard("{Space}");
    await expect
      .element(screen.getByRole("button", { name: /Verify release/ }))
      .not.toBeInTheDocument();
    await userEvent.keyboard("{Enter}");
    const finished = screen.getByRole("button", { name: /Verify release/ });
    await expect.element(finished).toBeVisible();
    finished.element().focus();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => router.state.location.pathname).toContain(child.id);
    const parentRow = screen
      .getByTestId(`sidebar-row-${variant}`)
      .filter({ hasText: parent.title });
    await expect
      .element(parentRow.getByRole("button", { name: new RegExp(parent.title) }))
      .toHaveAttribute("aria-current", "page");
    const activeCard = parentRow.element().closest(".bg-sidebar-row-active");
    expect(activeCard?.contains(finished.element())).toBe(true);
    await page.viewport(390, 844);
    await page.getByRole("button", { name: "Toggle main sidebar", exact: true }).click();
    const mobileTask = page.getByRole("button", { name: /Inspect branch/ });
    await expect.element(mobileTask).toBeVisible();
    expect(mobileTask.element().getBoundingClientRect().right).toBeLessThanOrEqual(390);
  },
);
