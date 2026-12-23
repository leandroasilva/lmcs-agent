import { ProviderDriverKind } from "@lmcstools/core";

const packages = new Map<ProviderDriverKind, string>([
  [ProviderDriverKind.make("codex"), "@openai/codex"],
  [ProviderDriverKind.make("claudeAgent"), "@anthropic-ai/claude-code"],
  [ProviderDriverKind.make("opencode"), "opencode-ai"],
]);

export const providerInstallationPackage = (driver: ProviderDriverKind) => packages.get(driver);

export const isNpmGlobalProviderInstallation = (lockKey: string | undefined) =>
  lockKey === "npm-global";
