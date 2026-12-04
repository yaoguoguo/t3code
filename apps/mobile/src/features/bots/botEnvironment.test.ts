import { EnvironmentId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { selectBotEnvironment } from "./botEnvironment";

it("keeps an explicitly selected bot environment when another server is still connected", () => {
  const first = EnvironmentId.make("first");
  const second = EnvironmentId.make("second");
  const local = { environmentId: first, connectionState: "connected", isEnabled: true } as const;
  const remote = { environmentId: second, connectionState: "offline", isEnabled: true } as const;
  const disabled = {
    ...remote,
    environmentId: EnvironmentId.make("disabled"),
    connectionState: "connected",
    isEnabled: false,
  } as const;
  const environments = [remote, disabled, local];
  expect(selectBotEnvironment(environments, null)).toEqual({
    connected: [local],
    environmentId: first,
  });
  expect(selectBotEnvironment(environments, second)).toEqual({
    connected: [local],
    environmentId: second,
  });
  expect(selectBotEnvironment([remote, disabled], null).environmentId).toBeNull();
});
