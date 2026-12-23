import { describe, expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ProviderDriverKind } from "@lmcstools/core";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import { ChildProcessSpawner } from "effect/unstable/process";
import {
  providerInstallationCanCancel,
  providerInstallationCommandFailureMessage,
  providerInstallationCommand,
  providerInstallationFailed,
  providerInstallationPackage,
  providerPackageManagerFromLockKey,
  providerPackageManagerSupportsLifecycleAllowlist,
  providerPackageManagerVersionFailureMessage,
} from "./providerInstallation.ts";
import { runProviderPackageCommand } from "./providerPackageCommand.ts";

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
    expect(providerPackageManagerFromLockKey("vite-plus-global")).toBe("vp");
    expect(providerPackageManagerFromLockKey("codex-native")).toBeUndefined();
    expect(providerPackageManagerFromLockKey(undefined)).toBeUndefined();
  });
});

describe("providerPackageManagerSupportsLifecycleAllowlist", () => {
  it("enables lifecycle allowlists only for supported npm and pnpm versions", () => {
    expect(providerPackageManagerSupportsLifecycleAllowlist("pnpm", "9.15.9")).toBe(false);
    expect(providerPackageManagerSupportsLifecycleAllowlist("pnpm", "10.4.0")).toBe(true);
    expect(providerPackageManagerSupportsLifecycleAllowlist("pnpm", "11.10.0")).toBe(true);
    expect(providerPackageManagerSupportsLifecycleAllowlist("npm", "10.8.2")).toBe(false);
    expect(providerPackageManagerSupportsLifecycleAllowlist("npm", "11.19.5")).toBe(true);
    expect(providerPackageManagerSupportsLifecycleAllowlist("bun", "1.3.10")).toBe(false);
    expect(providerPackageManagerSupportsLifecycleAllowlist("npm", "unknown")).toBe(false);
  });
});

describe("providerInstallationCommand", () => {
  it("uses each package manager's global install and removal commands", () => {
    expect(providerInstallationCommand("npm", "install", "@openai/codex")).toEqual([
      "install",
      "--global",
      "--allow-scripts=@openai/codex",
      "@openai/codex",
    ]);
    expect(providerInstallationCommand("npm", "install", "@openai/codex", false)).toEqual([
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
    expect(providerInstallationCommand("pnpm", "install", "opencode-ai")).toEqual([
      "add",
      "--global",
      "--allow-build=opencode-ai",
      "opencode-ai",
    ]);
    expect(providerInstallationCommand("pnpm", "install", "opencode-ai", false)).toEqual([
      "add",
      "--global",
      "opencode-ai",
    ]);
    expect(providerInstallationCommand("pnpm", "remove", "opencode-ai")).toEqual([
      "remove",
      "--global",
      "opencode-ai",
    ]);
    expect(providerInstallationCommand("vp", "remove", "opencode-ai")).toEqual([
      "uninstall",
      "--global",
      "opencode-ai",
    ]);
  });
});

describe("providerInstallationCommandFailureMessage", () => {
  it("names the active manager for failed commands and non-zero exits", () => {
    expect(providerInstallationCommandFailureMessage("bun", "install")).toContain("bun");
    expect(providerInstallationCommandFailureMessage("vp", "remove")).toContain("vp");
    expect(providerInstallationCommandFailureMessage("pnpm", "install", 17)).toBe(
      "pnpm install exited with code 17.",
    );
  });
});

describe("providerPackageManagerVersionFailureMessage", () => {
  it("explains when lifecycle policy cannot be selected", () => {
    expect(providerPackageManagerVersionFailureMessage("pnpm")).toContain("pnpm version");
    expect(providerPackageManagerVersionFailureMessage("npm")).toContain("npm is available");
  });
});

describe("providerInstallationFailed", () => {
  it("moves any active state to a failed terminal state with an actionable message", () => {
    const failed = providerInstallationFailed(
      {
        driver: ProviderDriverKind.make("codex"),
        operationId: "operation-1",
        phase: "installing",
        downloadedBytes: 0,
        totalBytes: null,
        version: null,
        installedVersion: null,
        canRemove: false,
        message: "Installing…",
      },
      "Refresh providers and try again.",
    );
    expect(failed.phase).toBe("failed");
    expect(failed.message).toBe("Refresh providers and try again.");
    expect(failed.operationId).toBe("operation-1");
  });
});

describe("providerInstallationCanCancel", () => {
  const runningState = {
    driver: ProviderDriverKind.make("codex"),
    operationId: "operation-1",
    phase: "installing" as const,
    downloadedBytes: 0,
    totalBytes: null,
    version: null,
    installedVersion: null,
    canRemove: false,
    message: null,
  };

  it("allows cancelling the matching active operation only", () => {
    expect(providerInstallationCanCancel(runningState, "operation-1", true)).toBe(true);
    expect(providerInstallationCanCancel(runningState, "other-operation", true)).toBe(false);
    expect(providerInstallationCanCancel(runningState, "operation-1", false)).toBe(false);
    expect(
      providerInstallationCanCancel({ ...runningState, phase: "succeeded" }, "operation-1", true),
    ).toBe(false);
  });
});

it.layer(NodeServices.layer)("provider package subprocess", (it) => {
  it.effect("runs the selected package command and returns its exit code", () =>
    Effect.gen(function* () {
      let spawnCount = 0;
      let killedCount = 0;
      const spawner = ChildProcessSpawner.make(() => {
        const isVersionCheck = spawnCount++ === 0;
        return Effect.succeed(
          ChildProcessSpawner.makeHandle({
            pid: ChildProcessSpawner.ProcessId(1),
            exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(isVersionCheck ? 0 : 7)),
            isRunning: Effect.succeed(false),
            kill: () => Effect.sync(() => killedCount++),
            unref: Effect.succeed(Effect.void),
            stdin: Sink.drain,
            stdout: isVersionCheck
              ? Stream.make(new TextEncoder().encode("11.10.0"))
              : Stream.empty,
            stderr: Stream.empty,
            all: Stream.empty,
            getInputFd: () => Sink.drain,
            getOutputFd: () => Stream.empty,
          }),
        );
      });
      const exitCode = yield* Effect.scoped(
        runProviderPackageCommand(spawner, "pnpm", "install", "opencode-ai"),
      );
      expect(exitCode).toBe(7);
      expect(spawnCount).toBe(2);
      expect(killedCount).toBe(2);
    }),
  );

  it.effect("uses pnpm 9 without the build allowlist", () =>
    Effect.gen(function* () {
      let spawnCount = 0;
      let killedCount = 0;
      const spawner = ChildProcessSpawner.make(() => {
        const isVersionCheck = spawnCount++ === 0;
        return Effect.succeed(
          ChildProcessSpawner.makeHandle({
            pid: ChildProcessSpawner.ProcessId(3),
            exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(0)),
            isRunning: Effect.succeed(false),
            kill: () => Effect.sync(() => killedCount++),
            unref: Effect.succeed(Effect.void),
            stdin: Sink.drain,
            stdout: isVersionCheck ? Stream.make(new TextEncoder().encode("9.15.9")) : Stream.empty,
            stderr: Stream.empty,
            all: Stream.empty,
            getInputFd: () => Sink.drain,
            getOutputFd: () => Stream.empty,
          }),
        );
      });
      const exitCode = yield* Effect.scoped(
        runProviderPackageCommand(spawner, "pnpm", "install", "opencode-ai"),
      );
      expect(exitCode).toBe(0);
      expect(spawnCount).toBe(2);
      expect(killedCount).toBe(2);
    }),
  );

  it.effect("does not install when the package manager version cannot be read", () =>
    Effect.gen(function* () {
      let spawnCount = 0;
      let killed = false;
      const spawner = ChildProcessSpawner.make(() => {
        spawnCount++;
        return Effect.succeed(
          ChildProcessSpawner.makeHandle({
            pid: ChildProcessSpawner.ProcessId(4),
            exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(1)),
            isRunning: Effect.succeed(false),
            kill: () => Effect.sync(() => (killed = true)),
            unref: Effect.succeed(Effect.void),
            stdin: Sink.drain,
            stdout: Stream.empty,
            stderr: Stream.empty,
            all: Stream.empty,
            getInputFd: () => Sink.drain,
            getOutputFd: () => Stream.empty,
          }),
        );
      });
      const exitCode = yield* Effect.scoped(
        runProviderPackageCommand(spawner, "npm", "install", "@openai/codex"),
      );
      expect(exitCode).toBe(-1);
      expect(spawnCount).toBe(1);
      expect(killed).toBe(true);
    }),
  );

  it.effect("kills the child process when the operation is interrupted", () =>
    Effect.gen(function* () {
      const waitingForExit = yield* Deferred.make<void>();
      let killed = false;
      const spawner = ChildProcessSpawner.make(() =>
        Effect.succeed(
          ChildProcessSpawner.makeHandle({
            pid: ChildProcessSpawner.ProcessId(2),
            exitCode: Deferred.succeed(waitingForExit, undefined).pipe(
              Effect.andThen(Effect.never),
            ),
            isRunning: Effect.succeed(true),
            kill: () => Effect.sync(() => (killed = true)),
            unref: Effect.succeed(Effect.void),
            stdin: Sink.drain,
            stdout: Stream.empty,
            stderr: Stream.empty,
            all: Stream.empty,
            getInputFd: () => Sink.drain,
            getOutputFd: () => Stream.empty,
          }),
        ),
      );

      yield* Effect.scoped(
        Effect.gen(function* () {
          const operation = yield* runProviderPackageCommand(
            spawner,
            "npm",
            "install",
            "@openai/codex",
          ).pipe(Effect.forkScoped);
          yield* Deferred.await(waitingForExit);
          yield* Fiber.interrupt(operation);
        }),
      );
      expect(killed).toBe(true);
    }),
  );
});
