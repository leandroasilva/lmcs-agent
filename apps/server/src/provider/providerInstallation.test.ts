import { describe, expect, it } from "@effect/vitest";
import { ProviderDriverKind } from "@lmcstools/core";
import {
  isNpmGlobalProviderInstallation,
  providerInstallationPackage,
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

describe("isNpmGlobalProviderInstallation", () => {
  it("allows changes only for the npm global installation", () => {
    expect(isNpmGlobalProviderInstallation("npm-global")).toBe(true);
    expect(isNpmGlobalProviderInstallation("bun-global")).toBe(false);
    expect(isNpmGlobalProviderInstallation("pnpm-global")).toBe(false);
    expect(isNpmGlobalProviderInstallation("codex-native")).toBe(false);
    expect(isNpmGlobalProviderInstallation(undefined)).toBe(false);
  });
});
