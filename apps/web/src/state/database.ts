import { WS_METHODS } from "@lmcstools/core";
import { createEnvironmentRpcCommand } from "@lmcstools/client/state/runtime";
import { connectionAtomRuntime } from "../connection/runtime";

export const databaseTestConnection = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:database:test-connection",
  tag: WS_METHODS.databaseTestConnection,
});

export const databaseListConnections = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:database:list-connections",
  tag: WS_METHODS.databaseListConnections,
});

export const databaseSaveConnection = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:database:save-connection",
  tag: WS_METHODS.databaseSaveConnection,
});

export const databaseRemoveConnection = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:database:remove-connection",
  tag: WS_METHODS.databaseRemoveConnection,
});

export const databaseListObjects = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:database:list-objects",
  tag: WS_METHODS.databaseListObjects,
});

export const databaseExecute = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:database:execute",
  tag: WS_METHODS.databaseExecute,
});
