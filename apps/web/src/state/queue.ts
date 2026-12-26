import { WS_METHODS } from "@lmcstools/core";
import { createEnvironmentRpcCommand } from "@lmcstools/client/state/runtime";
import { connectionAtomRuntime } from "../connection/runtime";

export const queueTestConnection = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:queue:test",
  tag: WS_METHODS.queueTestConnection,
});
export const queueListConnections = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:queue:list",
  tag: WS_METHODS.queueListConnections,
});
export const queueSaveConnection = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:queue:save",
  tag: WS_METHODS.queueSaveConnection,
});
export const queueRemoveConnection = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:queue:remove",
  tag: WS_METHODS.queueRemoveConnection,
});
export const queueListResources = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:queue:resources",
  tag: WS_METHODS.queueListResources,
});
