import {
  ANTIGRAVITY_DEFAULT_MODEL,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { DEFAULT_UNIFIED_SETTINGS, type UnifiedSettings } from "@t3tools/contracts/settings";
import { describe, expect, it } from "vite-plus/test";

import { resolveBotModelOptions } from "./BotFields.logic";

function provider(input: {
  driver: string;
  instanceId: string;
  displayName?: string;
  enabled?: boolean;
  installed?: boolean;
  status?: ServerProvider["status"];
  availability?: ServerProvider["availability"];
  authStatus?: ServerProvider["auth"]["status"];
  models?: ServerProvider["models"];
  subProviders?: ServerProvider["subProviders"];
}): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(input.instanceId),
    driver: ProviderDriverKind.make(input.driver),
    ...(input.displayName ? { displayName: input.displayName } : {}),
    enabled: input.enabled ?? true,
    installed: input.installed ?? true,
    version: null,
    status: input.status ?? "ready",
    ...(input.availability ? { availability: input.availability } : {}),
    auth: { status: input.authStatus ?? "authenticated" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: input.models ?? [],
    ...(input.subProviders ? { subProviders: input.subProviders } : {}),
    slashCommands: [],
    skills: [],
  };
}

function model(
  slug: string,
  name: string,
  extra: Partial<ServerProvider["models"][number]> = {},
): ServerProvider["models"][number] {
  return {
    slug,
    name,
    isCustom: false,
    capabilities: null,
    ...extra,
  };
}

describe("resolveBotModelOptions", () => {
  it("excludes providers disabled in settings or not ready in the picker", () => {
    const codexId = ProviderInstanceId.make("codex");
    const claudeId = ProviderInstanceId.make("claudeAgent");
    const cursorId = ProviderInstanceId.make("cursor");
    const policyBlockedId = ProviderInstanceId.make("opencode");
    const settings: UnifiedSettings = {
      ...DEFAULT_UNIFIED_SETTINGS,
      providerInstances: {
        // Snapshot still reports enabled: true (for example because another project enabled it).
        [codexId]: { driver: ProviderDriverKind.make("codex"), enabled: false },
        [claudeId]: { driver: ProviderDriverKind.make("claudeAgent"), enabled: true },
        [cursorId]: { driver: ProviderDriverKind.make("cursor"), enabled: true },
        [policyBlockedId]: { driver: ProviderDriverKind.make("opencode"), enabled: true },
      },
    };

    const result = resolveBotModelOptions({
      providers: [
        provider({
          driver: "codex",
          instanceId: codexId,
          enabled: true,
          models: [model("gpt-5.4", "GPT-5.4")],
        }),
        provider({
          driver: "claudeAgent",
          instanceId: claudeId,
          enabled: true,
          installed: false,
          status: "error",
          authStatus: "unauthenticated",
          models: [model("claude-opus-4-6", "Claude Opus 4.6")],
        }),
        provider({
          driver: "cursor",
          instanceId: cursorId,
          displayName: "Grok Build",
          enabled: true,
          models: [model("gemini-4-neon", "Gemini 4 Neon")],
        }),
        provider({
          driver: "opencode",
          instanceId: policyBlockedId,
          enabled: true,
          availability: "unavailable",
          models: [model("opencode-model", "OpenCode Model")],
        }),
      ],
      settings,
      projectId: null,
    });

    expect(result.options).toEqual([
      {
        selection: { instanceId: cursorId, model: "gemini-4-neon" },
        label: "Grok Build · Gemini 4 Neon",
      },
    ]);
    expect(result.fallbackOption).toBeNull();
  });

  it("applies project provider overrides when a default project is selected", () => {
    const projectA = ProjectId.make("project-a");
    const projectB = ProjectId.make("project-b");
    const codexId = ProviderInstanceId.make("codex");
    const cursorId = ProviderInstanceId.make("cursor");
    const settings: UnifiedSettings = {
      ...DEFAULT_UNIFIED_SETTINGS,
      providerInstances: {
        [codexId]: { driver: ProviderDriverKind.make("codex"), enabled: true },
        [cursorId]: { driver: ProviderDriverKind.make("cursor"), enabled: false },
      },
      projectSettingsOverrides: {
        [projectA]: {
          providerInstances: {
            [codexId]: { enabled: false },
            [cursorId]: { enabled: true },
          },
        },
      },
    };
    const providers = [
      provider({
        driver: "codex",
        instanceId: codexId,
        enabled: true,
        models: [model("gpt-5.4", "GPT-5.4")],
      }),
      provider({
        driver: "cursor",
        instanceId: cursorId,
        displayName: "Grok Build",
        enabled: true,
        models: [model("gemini-4-neon", "Gemini 4 Neon")],
      }),
    ];

    expect(
      resolveBotModelOptions({ providers, settings, projectId: projectA }).options.map(
        (option) => option.selection,
      ),
    ).toEqual([{ instanceId: cursorId, model: "gemini-4-neon" }]);

    expect(
      resolveBotModelOptions({ providers, settings, projectId: projectB }).options.map(
        (option) => option.selection,
      ),
    ).toEqual([{ instanceId: codexId, model: "gpt-5.4" }]);
  });

  it("filters hidden models, preserves custom models, and respects model order and favorites", () => {
    const cursorId = ProviderInstanceId.make("cursor");
    const settings: UnifiedSettings = {
      ...DEFAULT_UNIFIED_SETTINGS,
      providerInstances: {
        [cursorId]: {
          driver: ProviderDriverKind.make("cursor"),
          enabled: true,
          config: {
            customModels: [{ slug: "custom-model", name: "Custom Model", capabilities: null }],
          },
        },
      },
      providerModelPreferences: {
        [cursorId]: {
          hiddenModels: ["auto-smart", "grok-4.7"],
          modelOrder: ["gemini-4-carbon", "gemini-4-neon"],
        },
      },
      favorites: [{ provider: cursorId, model: "gemini-4-neon" }],
    };

    const result = resolveBotModelOptions({
      providers: [
        provider({
          driver: "cursor",
          instanceId: cursorId,
          displayName: "Grok Build",
          models: [
            model("auto-smart", "Auto"),
            model("grok-4.7", "Grok 4.7"),
            model("gemini-4-neon", "Gemini 4 Neon"),
            model("gemini-4-carbon", "Gemini 4 Carbon"),
          ],
        }),
      ],
      settings,
      projectId: null,
    });

    expect(result.options).toEqual([
      {
        selection: { instanceId: cursorId, model: "gemini-4-neon" },
        label: "Grok Build · Gemini 4 Neon",
      },
      {
        selection: { instanceId: cursorId, model: "gemini-4-carbon" },
        label: "Grok Build · Gemini 4 Carbon",
      },
      {
        selection: { instanceId: cursorId, model: "custom-model" },
        label: "Grok Build · Custom Model",
      },
    ]);
  });

  it("excludes Antigravity sentinel models and unavailable sub-provider models", () => {
    const antigravityId = ProviderInstanceId.make("antigravity");
    const fxId = ProviderInstanceId.make("fx");
    const settings: UnifiedSettings = {
      ...DEFAULT_UNIFIED_SETTINGS,
      providerInstances: {
        [antigravityId]: { driver: ProviderDriverKind.make("antigravity"), enabled: true },
        [fxId]: { driver: ProviderDriverKind.make("fx"), enabled: true },
      },
    };

    const result = resolveBotModelOptions({
      providers: [
        provider({
          driver: "antigravity",
          instanceId: antigravityId,
          models: [model(ANTIGRAVITY_DEFAULT_MODEL, "Default"), model("ag-pro", "AG Pro")],
        }),
        provider({
          driver: "fx",
          instanceId: fxId,
          status: "warning",
          subProviders: [{ name: "Codex", unavailableReason: "Signed out" }, { name: "Claude" }],
          models: [
            model("fx-codex", "FX Codex", { subProvider: "Codex" }),
            model("fx-claude", "FX Claude", { subProvider: "Claude" }),
          ],
        }),
      ],
      settings,
      projectId: null,
    });

    expect(result.options.map((option) => option.selection)).toEqual([
      { instanceId: antigravityId, model: "ag-pro" },
      { instanceId: fxId, model: "fx-claude" },
    ]);
  });

  it("keeps an existing saved model as a fallback option when it is hidden or disabled", () => {
    const cursorId = ProviderInstanceId.make("cursor");
    const settings: UnifiedSettings = {
      ...DEFAULT_UNIFIED_SETTINGS,
      providerInstances: {
        [cursorId]: { driver: ProviderDriverKind.make("cursor"), enabled: true },
      },
      providerModelPreferences: {
        [cursorId]: {
          hiddenModels: ["grok-4.7"],
          modelOrder: [],
        },
      },
    };

    const result = resolveBotModelOptions({
      providers: [
        provider({
          driver: "cursor",
          instanceId: cursorId,
          displayName: "Grok Build",
          models: [model("grok-4.7", "Grok 4.7"), model("gemini-4-neon", "Gemini 4 Neon")],
        }),
      ],
      settings,
      projectId: null,
      selectedModel: { instanceId: cursorId, model: "grok-4.7" },
    });

    expect(result.options.map((option) => option.selection)).toEqual([
      { instanceId: cursorId, model: "gemini-4-neon" },
    ]);
    expect(result.fallbackOption).toEqual({
      selection: { instanceId: cursorId, model: "grok-4.7" },
      label: "Grok Build · Grok 4.7",
    });
  });
});
