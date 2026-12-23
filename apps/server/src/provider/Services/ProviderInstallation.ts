import type {
  ProviderInstallCancelInput,
  ProviderInstallState,
  ProviderSetupError,
  ProviderSetupInput,
} from "@lmcstools/core";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Stream from "effect/Stream";

export interface ProviderInstallationShape {
  readonly start: (
    input: ProviderSetupInput,
  ) => Effect.Effect<ProviderInstallState, ProviderSetupError>;
  readonly cancel: (
    input: ProviderInstallCancelInput,
  ) => Effect.Effect<ProviderInstallState, ProviderSetupError>;
  readonly remove: (
    input: ProviderSetupInput,
  ) => Effect.Effect<ProviderInstallState, ProviderSetupError>;
  readonly changes: (input: ProviderSetupInput) => Stream.Stream<ProviderInstallState>;
}

export class ProviderInstallation extends Context.Service<
  ProviderInstallation,
  ProviderInstallationShape
>()("lmcs/provider/Services/ProviderInstallation") {}
