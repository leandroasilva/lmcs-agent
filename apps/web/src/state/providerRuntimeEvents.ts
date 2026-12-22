import { WS_METHODS } from "@lmcstools/core";
import { createEnvironmentRpcSubscriptionAtomFamily } from "@lmcstools/client/state/runtime";

import { connectionAtomRuntime } from "../connection/runtime";

export const providerRuntimeEvents = createEnvironmentRpcSubscriptionAtomFamily(
  connectionAtomRuntime,
  {
    label: "environment-data:provider-runtime:events",
    tag: WS_METHODS.subscribeProviderRuntimeEvents,
  },
);
