import type { WorkspaceState } from "../../state/workspaceModel";

export interface WorkspaceConnectionStatusPresentation {
  readonly label: string;
  /** True while actively working (connecting/syncing) — render a spinner. False for offline/error/idle states — render a wifi-slash icon. */
  readonly showsProgress: boolean;
}

export interface WorkspaceConnectionStatusCopy {
  readonly offline: string;
  readonly reconnectingEnvironment: (label: string) => string;
  readonly reconnectingEnvironments: (count: number) => string;
  readonly syncingThreads: string;
  readonly loadingThreads: string;
  readonly notConnected: string;
}

const DEFAULT_COPY: WorkspaceConnectionStatusCopy = {
  offline: "You are offline",
  reconnectingEnvironment: (label) => `Reconnecting to ${label}`,
  reconnectingEnvironments: (count) => `Reconnecting ${count} environments`,
  syncingThreads: "Syncing threads...",
  loadingThreads: "Loading threads...",
  notConnected: "Not connected",
};

function shouldShowWorkspaceConnectionStatus(state: WorkspaceState): boolean {
  return (
    state.networkStatus === "offline" ||
    state.connectionError !== null ||
    state.hasConnectingEnvironment ||
    state.hasPendingShellSnapshot ||
    (state.hasLoadedShellSnapshot && !state.hasReadyEnvironment)
  );
}

function workspaceConnectionStatusLabel(
  state: WorkspaceState,
  copy: WorkspaceConnectionStatusCopy,
): string {
  if (state.networkStatus === "offline") return copy.offline;
  if (state.connectingEnvironments.length === 1) {
    return copy.reconnectingEnvironment(state.connectingEnvironments[0]!.environmentLabel);
  }
  if (state.connectingEnvironments.length > 1) {
    return copy.reconnectingEnvironments(state.connectingEnvironments.length);
  }
  if (state.connectionError !== null) return state.connectionError;
  if (state.hasPendingShellSnapshot) {
    return state.hasLoadedShellSnapshot ? copy.syncingThreads : copy.loadingThreads;
  }
  return copy.notConnected;
}

/** Header-title presentation of the connection state, or null while connected. */
export function workspaceConnectionStatusPresentation(
  state: WorkspaceState,
  copy: WorkspaceConnectionStatusCopy = DEFAULT_COPY,
): WorkspaceConnectionStatusPresentation | null {
  if (!shouldShowWorkspaceConnectionStatus(state)) return null;
  return {
    label: workspaceConnectionStatusLabel(state, copy),
    showsProgress:
      state.networkStatus !== "offline" &&
      state.connectionError === null &&
      (state.connectingEnvironments.length > 0 || state.hasPendingShellSnapshot),
  };
}
