import { resolveSpawnCommand } from "@lmcstools/core/shell";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { ChildProcess } from "effect/unstable/process";
import * as ChildProcessSpawner from "effect/unstable/process/ChildProcessSpawner";

import {
  providerInstallationCommand,
  providerPackageManagerSupportsLifecycleAllowlist,
  type ProviderPackageManager,
} from "./providerInstallation.ts";

const readPackageManagerVersion = Effect.fn("readProviderPackageManagerVersion")(function* (
  spawner: ChildProcessSpawner.ChildProcessSpawner["Service"],
  manager: ProviderPackageManager,
) {
  const resolved = yield* resolveSpawnCommand(manager, ["--version"]);
  const child = yield* spawner.spawn(
    ChildProcess.make(resolved.command, resolved.args, { shell: resolved.shell }),
  );
  yield* Effect.addFinalizer(() => child.kill().pipe(Effect.ignore));
  const [exitCode, version] = yield* Effect.all([
    child.exitCode,
    child.stdout.pipe(Stream.decodeText(), Stream.mkString),
    Stream.runDrain(child.stderr),
  ]);
  return Number(exitCode) === 0 ? version.trim() : "";
});

export const runProviderPackageCommand = Effect.fn("runProviderPackageCommand")(function* (
  spawner: ChildProcessSpawner.ChildProcessSpawner["Service"],
  manager: ProviderPackageManager,
  action: "install" | "remove",
  packageName: string,
) {
  let supportsLifecycleAllowlist = false;
  if ((manager === "npm" || manager === "pnpm") && action === "install") {
    const version = yield* readPackageManagerVersion(spawner, manager);
    if (!version) return -1;
    supportsLifecycleAllowlist = providerPackageManagerSupportsLifecycleAllowlist(manager, version);
  }
  const args = providerInstallationCommand(
    manager,
    action,
    packageName,
    supportsLifecycleAllowlist,
  );
  const resolved = yield* resolveSpawnCommand(manager, args);
  const child = yield* spawner.spawn(
    ChildProcess.make(resolved.command, resolved.args, { shell: resolved.shell }),
  );
  yield* Effect.addFinalizer(() => child.kill().pipe(Effect.ignore));
  const [exitCode] = yield* Effect.all(
    [child.exitCode, Stream.runDrain(child.stdout), Stream.runDrain(child.stderr)],
    { concurrency: "unbounded" },
  );
  return Number(exitCode);
});
