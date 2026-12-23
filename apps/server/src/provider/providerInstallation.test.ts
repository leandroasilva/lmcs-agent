import { describe, expect, it } from "@effect/vitest";
import { ProviderDriverKind } from "@lmcstools/core";
import {
  providerInstallationCommand,
  providerInstallationPackage,
  providerPackageManagerFromLockKey,
} from "./providerInstallation.ts";

describe("providerInstallationPackage", () => {
  it("maps the supported CLI drivers to their managed npm packages", () => {
    expect(providerInstallationPackage(ProviderDriverKind.make("codex"))).toBe("@openai/codex");
    expect(providerInstallationPackage(ProviderDriverKind.make("claudeAgent"))).toBe(
      "@anthropic-ai/claude-code",
    );
    expect(providerInstallationPackage(ProviderDriverKind.make("opencode"))).toBe("opencode-ai");
  });

  it("does not expose package installation for manual or external runtimes", () => {
    expect(providerInstallationPackage(ProviderDriverKind.make("localLlm"))).toBeUndefined();
    expect(providerInstallationPackage(ProviderDriverKind.make("commandCode"))).toBeUndefined();
  });
});

describe("providerPackageManagerFromLockKey", () => {
  it("recognizes supported global package managers and rejects native installers", () => {
    expect(providerPackageManagerFromLockKey("npm-global")).toBe("npm");
    expect(providerPackageManagerFromLockKey("bun-global")).toBe("bun");
    expect(providerPackageManagerFromLockKey("pnpm-global")).toBe("pnpm");
    expect(providerPackageManagerFromLockKey("vite-plus-global")).toBeUndefined();
    expect(providerPackageManagerFromLockKey("codex-native")).toBeUndefined();
    expect(providerPackageManagerFromLockKey(undefined)).toBeUndefined();
  });
});

describe("providerInstallationCommand", () => {
  it("uses each package manager's global install and removal commands", () => {
    expect(providerInstallationCommand("npm", "install", "@openai/codex")).toEqual([
      "install",
      "--global",
      "@openai/codex",
    ]);
    expect(providerInstallationCommand("npm", "remove", "@openai/codex")).toEqual([
      "uninstall",
      "--global",
      "@openai/codex",
    ]);
    expect(providerInstallationCommand("bun", "install", "opencode-ai")).toEqual([
      "add",
      "--global",
      "opencode-ai",
    ]);
    expect(providerInstallationCommand("pnpm", "remove", "opencode-ai")).toEqual([
      "remove",
      "--global",
      "opencode-ai",
    ]);
  });
});
