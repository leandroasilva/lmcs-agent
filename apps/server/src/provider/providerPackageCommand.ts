import { resolveSpawnCommand } from "@lmcstools/core/shell";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { ChildProcess } from "effect/unstable/process";
import * as ChildProcessSpawner from "effect/unstable/process/ChildProcessSpawner";

import {
  providerInstallationCommand,
  type ProviderPackageManager,
} from "./providerInstallation.ts";

export const runProviderPackageCommand = Effect.fn("runProviderPackageCommand")(function* (
  spawner: ChildProcessSpawner.ChildProcessSpawner["Service"],
  manager: ProviderPackageManager,
  action: "install" | "remove",
  packageName: string,
) {
  const args = providerInstallationCommand(manager, action, packageName);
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
