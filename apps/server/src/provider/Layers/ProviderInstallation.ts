import {
  ProviderDriverKind,
  ProviderSetupError,
  type ProviderInstallState,
  type ProviderInstanceId,
  type ProviderSetupInput,
} from "@lmcstools/core";
import { ChildProcessSpawner } from "effect/unstable/process";
import * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import { ProviderInstanceRegistry } from "../Services/ProviderInstanceRegistry.ts";
import { ProviderInstallation } from "../Services/ProviderInstallation.ts";
import { ProviderRegistry } from "../Services/ProviderRegistry.ts";
import {
  providerInstallationCanCancel,
  providerInstallationCommandFailureMessage,
  providerInstallationFailed,
  providerInstallationPackage,
  providerPackageManagerVersionFailureMessage,
  providerPackageManagerFromLockKey,
  type ProviderPackageManager,
} from "../providerInstallation.ts";
import { runProviderPackageCommand } from "../providerPackageCommand.ts";

const idleState = (
  driver: ProviderDriverKind,
  version: string | null = null,
  installedVersion: string | null = null,
  canRemove = false,
): ProviderInstallState => ({
  driver,
  operationId: null,
  phase: "idle",
  downloadedBytes: 0,
  totalBytes: null,
  version,
  installedVersion,
  canRemove,
  message: null,
});

export const layer = Layer.effect(
  ProviderInstallation,
  Effect.gen(function* () {
    const instances = yield* ProviderInstanceRegistry;
    const providers = yield* ProviderRegistry;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const crypto = yield* Crypto.Crypto;
    const states = yield* Ref.make(new Map<ProviderInstanceId, ProviderInstallState>());
    const events = yield* PubSub.unbounded<{
      readonly instanceId: ProviderInstanceId;
      readonly state: ProviderInstallState;
    }>();
    const active = new Map<ProviderInstanceId, Fiber.Fiber<void>>();
    const operationLock = yield* Semaphore.make(1);

    const publish = Effect.fn("ProviderInstallation.publish")(function* (
      instanceId: ProviderInstanceId,
      state: ProviderInstallState,
    ) {
      yield* Ref.update(states, (current) => new Map(current).set(instanceId, state));
      yield* PubSub.publish(events, { instanceId, state });
    });

    const target = Effect.fn("ProviderInstallation.target")(function* (
      input: ProviderSetupInput,
      operation: string,
    ) {
      const instance = yield* instances.getInstance(input.instanceId);
      if (!instance) {
        return yield* new ProviderSetupError({
          instanceId: input.instanceId,
          operation,
          detail: "This provider instance is no longer available.",
        });
      }
      const packageName = providerInstallationPackage(instance.driverKind);
      if (!packageName) {
        return yield* new ProviderSetupError({
          instanceId: input.instanceId,
          operation,
          detail: "One-click installation is not supported for this provider.",
        });
      }
      const currentProvider = (yield* providers.getProviders).find(
        (provider) => provider.instanceId === input.instanceId,
      );
      let packageManager: ProviderPackageManager = "npm";
      if (currentProvider?.installed) {
        const capabilities = yield* providers.getProviderMaintenanceCapabilitiesForInstance(
          input.instanceId,
          instance.driverKind,
          { fresh: true },
        );
        const manager = providerPackageManagerFromLockKey(capabilities.update?.lockKey);
        if (!manager) {
          return yield* new ProviderSetupError({
            instanceId: input.instanceId,
            operation,
            detail: "This provider uses an installer that LMCS cannot safely replace or remove.",
          });
        }
        packageManager = manager;
      }
      if (operation === "remove" && !currentProvider?.installed) {
        return yield* new ProviderSetupError({
          instanceId: input.instanceId,
          operation,
          detail: "This provider is not installed.",
        });
      }
      return { instance, packageName, packageManager };
    });

    const run = Effect.fn("ProviderInstallation.runCommand")(function* (
      instanceId: ProviderInstanceId,
      operationId: string,
      driver: ProviderDriverKind,
      packageName: string,
      packageManager: ProviderPackageManager,
      action: "install" | "remove",
    ) {
      const previous = (yield* providers.getProviders).find(
        (provider) => provider.instanceId === instanceId,
      );
      const state: ProviderInstallState = {
        driver,
        operationId,
        phase: action === "install" ? "installing" : "removing",
        downloadedBytes: 0,
        totalBytes: null,
        version: previous?.versionAdvisory?.latestVersion ?? null,
        installedVersion: previous?.version ?? null,
        canRemove: previous?.installed === true,
        message:
          action === "install"
            ? `Installing ${packageName} with ${packageManager}…`
            : `Removing ${packageName} with ${packageManager}…`,
      };
      yield* publish(instanceId, state);
      const result = yield* runProviderPackageCommand(
        spawner,
        packageManager,
        action,
        packageName,
      ).pipe(Effect.scoped, Effect.timeout("10 minutes"), Effect.result);

      if (result._tag === "Failure" || result.success !== 0) {
        const failed = providerInstallationFailed(
          state,
          result._tag === "Failure"
            ? providerInstallationCommandFailureMessage(packageManager, action)
            : result.success === -1
              ? providerPackageManagerVersionFailureMessage(packageManager)
              : providerInstallationCommandFailureMessage(packageManager, action, result.success),
        );
        yield* publish(instanceId, failed);
        return;
      }

      const refreshExit = yield* providers.refreshInstance(instanceId).pipe(Effect.exit);
      if (Exit.isFailure(refreshExit)) {
        yield* publish(
          instanceId,
          providerInstallationFailed(
            state,
            action === "install"
              ? "The package was installed, but provider status could not be refreshed. Refresh providers to confirm."
              : "The package was removed, but provider status could not be refreshed. Refresh providers to confirm.",
          ),
        );
        return;
      }
      const refreshed = refreshExit.value;
      const installed = refreshed.find((provider) => provider.instanceId === instanceId);
      yield* publish(instanceId, {
        ...state,
        phase: "succeeded",
        version: installed?.versionAdvisory?.latestVersion ?? state.version,
        installedVersion: action === "install" ? (installed?.version ?? null) : null,
        canRemove: action === "install" && installed?.installed === true,
        message: action === "install" ? "Provider installed." : "Provider removed.",
      });
    });

    const begin = Effect.fn("ProviderInstallation.begin")(function* (
      input: ProviderSetupInput,
      action: "install" | "remove",
    ) {
      return yield* operationLock.withPermit(
        Effect.gen(function* () {
          const { instance, packageName, packageManager } = yield* target(input, action);
          if (active.has(input.instanceId)) {
            return yield* new ProviderSetupError({
              instanceId: input.instanceId,
              operation: action,
              detail: "A provider installation operation is already running.",
            });
          }
          const operationId = yield* crypto.randomUUIDv4.pipe(
            Effect.mapError(
              () =>
                new ProviderSetupError({
                  instanceId: input.instanceId,
                  operation: action,
                  detail: "Could not create the provider operation. Try again.",
                }),
            ),
          );
          const initial: ProviderInstallState = {
            ...idleState(instance.driverKind),
            operationId,
            phase: action === "install" ? "installing" : "removing",
            message:
              action === "install"
                ? "Starting provider installation…"
                : "Starting provider removal…",
          };
          yield* publish(input.instanceId, initial);
          const fiber = yield* run(
            input.instanceId,
            operationId,
            instance.driverKind,
            packageName,
            packageManager,
            action,
          ).pipe(
            Effect.catchCause(() =>
              publish(
                input.instanceId,
                providerInstallationFailed(
                  initial,
                  "The provider package operation ended unexpectedly. Refresh providers and try again.",
                ),
              ),
            ),
            Effect.ensuring(Effect.sync(() => active.delete(input.instanceId))),
            Effect.forkDetach,
          );
          active.set(input.instanceId, fiber);
          return initial;
        }),
      );
    });

    return ProviderInstallation.of({
      start: (input) => begin(input, "install"),
      remove: (input) => begin(input, "remove"),
      cancel: (input) =>
        Effect.gen(function* () {
          const fiber = active.get(input.instanceId);
          const current = (yield* Ref.get(states)).get(input.instanceId);
          if (
            !fiber ||
            !current ||
            !providerInstallationCanCancel(current, input.operationId, true)
          ) {
            return yield* new ProviderSetupError({
              instanceId: input.instanceId,
              operation: "cancel",
              detail: "This installation is no longer running.",
            });
          }
          yield* Fiber.interrupt(fiber);
          const cancelled = {
            ...current,
            phase: "cancelled" as const,
            message: "Operation cancelled.",
          };
          yield* publish(input.instanceId, cancelled);
          return cancelled;
        }),
      changes: (input) =>
        Stream.unwrap(
          Effect.gen(function* () {
            const subscription = yield* PubSub.subscribe(events);
            const current = (yield* Ref.get(states)).get(input.instanceId);
            const instance = current ? undefined : yield* instances.getInstance(input.instanceId);
            const provider = current
              ? undefined
              : (yield* providers.getProviders).find(
                  (item) => item.instanceId === input.instanceId,
                );
            const driver =
              current?.driver ??
              instance?.driverKind ??
              provider?.driver ??
              ProviderDriverKind.make("unknown");
            const initial =
              current ??
              idleState(
                driver,
                provider?.versionAdvisory?.latestVersion ?? null,
                provider?.installed === true ? provider.version : null,
                providerInstallationPackage(driver) !== undefined &&
                  provider?.installed === true &&
                  provider.setup?.canInstall === true,
              );
            const changes = Stream.fromEffectRepeat(PubSub.take(subscription)).pipe(
              Stream.filter((event) => event.instanceId === input.instanceId),
              Stream.map((event) => event.state),
            );
            return Stream.concat(Stream.succeed(initial), changes);
          }),
        ),
    });
  }),
);
