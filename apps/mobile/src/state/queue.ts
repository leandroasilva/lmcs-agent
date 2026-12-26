import { createEnvironmentRpcCommand } from "@lmcstools/client/state/runtime";
import { WS_METHODS } from "@lmcstools/core";
import { connectionAtomRuntime } from "../connection/runtime";

export const queueEnvironment = {
  listConnections: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "mobile:queue:list",
    tag: WS_METHODS.queueListConnections,
  }),
  listResources: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "mobile:queue:resources",
    tag: WS_METHODS.queueListResources,
  }),
};
