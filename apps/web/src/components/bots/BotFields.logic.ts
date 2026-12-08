import { resolveProvidersForCwd } from "@t3tools/client-runtime/providerSkills";
import {
  ANTIGRAVITY_DEFAULT_MODEL,
  type ModelSelection,
  type ProjectId,
  type ServerProvider,
} from "@t3tools/contracts";
import type { UnifiedSettings } from "@t3tools/contracts/settings";

import { sortModelsForProviderInstance } from "~/modelOrdering";
import { getAppModelOptionsForInstance } from "~/modelSelection";
import { isProviderInstancePickerReady, providerInstanceEntriesFor } from "~/providerInstances";

export interface BotModelOption {
  readonly selection: ModelSelection;
  readonly label: string;
}

export function resolveBotModelOptions(input: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly settings: UnifiedSettings;
  readonly projectId: ProjectId | null;
  readonly projectWorkspaceRoot?: string | null;
  readonly selectedModel?: ModelSelection | null;
}): {
  readonly options: ReadonlyArray<BotModelOption>;
  readonly fallbackOption: BotModelOption | null;
} {
  const scopedProviders = resolveProvidersForCwd(
    input.providers,
    input.projectWorkspaceRoot ?? null,
  );
  const entries = providerInstanceEntriesFor(scopedProviders, input.settings, input.projectId);
  const options: BotModelOption[] = [];

  for (const entry of entries) {
    if (!isProviderInstancePickerReady(entry)) continue;
    const unavailableSubProviders = new Set(
      entry.snapshot.subProviders?.flatMap((subProvider) =>
        subProvider.unavailableReason === undefined ? [] : [subProvider.name],
      ),
    );
    const visibleModels = getAppModelOptionsForInstance(input.settings, entry).filter(
      (model) =>
        !(entry.driverKind === "antigravity" && model.slug === ANTIGRAVITY_DEFAULT_MODEL) &&
        (model.subProvider === undefined || !unavailableSubProviders.has(model.subProvider)),
    );
    const favoriteModels = new Set(
      input.settings.favorites
        .filter((favorite) => favorite.provider === entry.instanceId)
        .map((favorite) => favorite.model),
    );
    const orderedModels =
      favoriteModels.size > 0
        ? sortModelsForProviderInstance(visibleModels, { favoriteModels, groupFavorites: true })
        : visibleModels;
    for (const model of orderedModels) {
      options.push({
        selection: { instanceId: entry.instanceId, model: model.slug },
        label: `${entry.displayName} · ${model.name}`,
      });
    }
  }

  const selectedModel = input.selectedModel ?? null;
  if (
    selectedModel === null ||
    options.some(
      (option) =>
        option.selection.instanceId === selectedModel.instanceId &&
        option.selection.model === selectedModel.model,
    )
  ) {
    return { options, fallbackOption: null };
  }

  const savedEntry = entries.find((entry) => entry.instanceId === selectedModel.instanceId);
  const savedModel = savedEntry?.models.find((entry) => entry.slug === selectedModel.model);
  return {
    options,
    fallbackOption: {
      selection: selectedModel,
      label: savedEntry
        ? `${savedEntry.displayName} · ${savedModel?.name ?? selectedModel.model}`
        : selectedModel.model,
    },
  };
}
