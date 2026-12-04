import type { EnvironmentId } from "@t3tools/contracts";
import type { EnvironmentConnectionSummary } from "@t3tools/client-runtime/state/presentation";

export function selectBotEnvironment<
  T extends Pick<EnvironmentConnectionSummary, "environmentId" | "connectionState" | "isEnabled">,
>(environments: readonly T[], selected: EnvironmentId | null) {
  const connected = environments.filter(
    (entry) => entry.isEnabled && entry.connectionState === "connected",
  );
  return { connected, environmentId: selected ?? connected[0]?.environmentId ?? null };
}
