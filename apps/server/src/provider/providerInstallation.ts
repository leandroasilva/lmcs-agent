import { ProviderDriverKind, type ProviderInstallState } from "@lmcstools/core";

const packages = new Map<ProviderDriverKind, string>([
  [ProviderDriverKind.make("codex"), "@openai/codex"],
  [ProviderDriverKind.make("claudeAgent"), "@anthropic-ai/claude-code"],
  [ProviderDriverKind.make("opencode"), "opencode-ai"],
]);

export const providerInstallationPackage = (driver: ProviderDriverKind) => packages.get(driver);

export type ProviderPackageManager = "npm" | "bun" | "pnpm" | "vp";

export const providerPackageManagerSupportsLifecycleAllowlist = (
  manager: ProviderPackageManager,
  version: string,
) => {
  const majorVersion = Number.parseInt(version.split(".")[0] ?? "", 10);
  if (!Number.isFinite(majorVersion)) return false;
  return manager === "npm" ? majorVersion >= 11 : manager === "pnpm" && majorVersion >= 10;
};

export const providerPackageManagerFromLockKey = (
  lockKey: string | undefined,
): ProviderPackageManager | undefined => {
  switch (lockKey) {
    case "npm-global":
      return "npm";
    case "bun-global":
      return "bun";
    case "pnpm-global":
      return "pnpm";
    case "vite-plus-global":
      return "vp";
    default:
      return undefined;
  }
};

export const providerInstallationCommand = (
  manager: ProviderPackageManager,
  action: "install" | "remove",
  packageName: string,
  supportsLifecycleAllowlist = true,
): ReadonlyArray<string> => {
  if (manager === "npm")
    return action === "install"
      ? [
          "install",
          "--global",
          ...(supportsLifecycleAllowlist ? [`--allow-scripts=${packageName}`] : []),
          packageName,
        ]
      : ["uninstall", "--global", packageName];
  if (manager === "vp")
    return action === "install"
      ? ["install", "--global", packageName]
      : ["uninstall", "--global", packageName];
  if (manager === "pnpm")
    return action === "install"
      ? [
          "add",
          "--global",
          ...(supportsLifecycleAllowlist ? [`--allow-build=${packageName}`] : []),
          packageName,
        ]
      : ["remove", "--global", packageName];
  return action === "install"
    ? ["add", "--global", packageName]
    : ["remove", "--global", packageName];
};

export const providerInstallationFailed = (
  state: ProviderInstallState,
  message: string,
): ProviderInstallState => ({ ...state, phase: "failed", message });

export const providerInstallationCommandFailureMessage = (
  manager: ProviderPackageManager,
  action: "install" | "remove",
  exitCode?: number,
) =>
  exitCode === undefined
    ? `The ${manager} package command failed. Check that ${manager} is installed and try again.`
    : `${manager} ${action} exited with code ${exitCode}.`;

export const providerPackageManagerVersionFailureMessage = (manager: ProviderPackageManager) =>
  `Could not read the ${manager} version. Check that ${manager} is available and try again.`;

export const providerInstallationCanCancel = (
  state: ProviderInstallState | undefined,
  operationId: string,
  hasActiveFiber: boolean,
) =>
  hasActiveFiber &&
  state?.operationId === operationId &&
  (state.phase === "installing" || state.phase === "removing");
