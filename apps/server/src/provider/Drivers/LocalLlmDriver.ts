import {
  type CustomModelSetting,
  LocalLlmSettings,
  ProviderDriverKind,
  type ServerProviderModel,
} from "@lmcstools/core";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpClient from "effect/unstable/http/HttpClient";
import * as Schema from "effect/Schema";
import { createModelCapabilities, readCustomModelEntries } from "@lmcstools/core/model";

import * as BackgroundPolicy from "../../background/BackgroundPolicy.ts";
import { withInstanceIdentity } from "./instanceIdentity.ts";
import { makeManualOnlyProviderMaintenanceCapabilities } from "../providerMaintenance.ts";
import { ProviderDriverError } from "../Errors.ts";
import {
  defaultProviderContinuationIdentity,
  type ProviderDriver,
  type ProviderInstance,
} from "../ProviderDriver.ts";
import { makeManagedServerProvider } from "../makeManagedServerProvider.ts";
import {
  buildServerProvider,
  providerModelsFromSettings,
  type ProviderProbeResult,
  type ServerProviderDraft,
} from "../providerSnapshot.ts";
import {
  haveProviderSnapshotSettingsChanged,
  makeProviderSnapshotSettingsSource,
  type ProviderSnapshotSettings,
} from "../providerUpdateSettings.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import { ServerConfig } from "../../config.ts";
import { makeLocalLlmTextGeneration } from "./LocalLlm/textGeneration.ts";
import {
  fetchModels,
  ModelListingUnsupportedError,
  type LocalLlmClientConfig,
} from "./LocalLlm/httpClient.ts";
import { makeLocalLlmAdapter } from "../Layers/LocalLlmAdapter.ts";

const decodeLocalLlmSettings = Schema.decodeSync(LocalLlmSettings);

const DRIVER_KIND = ProviderDriverKind.make("localLlm");

export type LocalLlmDriverEnv =
  | ServerSettingsService
  | BackgroundPolicy.BackgroundPolicy
  | FileSystem.FileSystem
  | HttpClient.HttpClient
  | ServerConfig;

const LOCAL_LLM_PRESENTATION = {
  displayName: "LMCS Agent (Local / API)",
  supportsConversationRollback: true,
  reportsContextWindow: false,
} as const;

const EMPTY_CAPABILITIES = createModelCapabilities({
  optionDescriptors: [],
});

function localLlmModelsFromConfig(
  config: LocalLlmClientConfig,
  customModels: ReadonlyArray<CustomModelSetting> | undefined,
  discoveredModels: ReadonlyArray<{ id: string }> = [],
): ReadonlyArray<ServerProviderModel> {
  const models: ServerProviderModel[] = [];

  if (config.model.length > 0) {
    models.push({
      slug: config.model,
      name: config.model,
      isCustom: false,
      capabilities: EMPTY_CAPABILITIES,
    });
  }

  for (const m of discoveredModels) {
    if (m.id !== config.model && !models.some((existing) => existing.slug === m.id)) {
      models.push({
        slug: m.id,
        name: m.id,
        isCustom: false,
        capabilities: EMPTY_CAPABILITIES,
      });
    }
  }

  const customEntries = new Map(
    readCustomModelEntries(customModels).map((entry) => [entry.slug, entry] as const),
  );
  return providerModelsFromSettings(models, customModels ?? [], EMPTY_CAPABILITIES).map((model) => {
    const custom = customEntries.get(model.slug);
    if (!custom) return model;
    return {
      ...model,
      ...(custom.name !== custom.slug ? { name: custom.name } : {}),
      ...(custom.capabilities ? { capabilities: custom.capabilities } : {}),
      isCustom: true,
    };
  });
}

function buildInitialLocalLlmSnapshot(
  settings: LocalLlmSettings,
): Effect.Effect<ServerProviderDraft> {
  return Effect.gen(function* () {
    const checkedAt = yield* Effect.map(DateTime.now, DateTime.formatIso);
    const config: LocalLlmClientConfig = {
      baseUrl: settings.baseUrl,
      apiKey: settings.apiKey,
      model: settings.model,
      apiFormat: settings.apiFormat,
    };
    const models = localLlmModelsFromConfig(config, settings.customModels);

    if (!settings.enabled) {
      return buildServerProvider({
        presentation: LOCAL_LLM_PRESENTATION,
        enabled: false,
        checkedAt,
        models,
        probe: {
          installed: true,
          version: null,
          status: "warning",
          auth: { status: "unknown" },
          message: "Local LLM is disabled in LMCS Code settings.",
        },
      });
    }

    if (!settings.baseUrl) {
      return buildServerProvider({
        presentation: LOCAL_LLM_PRESENTATION,
        enabled: true,
        checkedAt,
        models,
        probe: {
          installed: true,
          version: null,
          status: "warning",
          auth: { status: "unknown" },
          message: "Base URL is not configured.",
        },
      });
    }

    return buildServerProvider({
      presentation: LOCAL_LLM_PRESENTATION,
      enabled: true,
      checkedAt,
      models,
      probe: {
        installed: true,
        version: null,
        status: "warning",
        auth: { status: "unknown" },
        message: "Checking local LLM server...",
      },
    });
  });
}

export function checkLocalLlmStatus(
  httpClient: HttpClient.HttpClient,
  config: LocalLlmClientConfig,
  settings: LocalLlmSettings,
): Effect.Effect<ServerProviderDraft> {
  return Effect.gen(function* () {
    const checkedAt = yield* Effect.map(DateTime.now, DateTime.formatIso);

    if (!settings.enabled) {
      return buildServerProvider({
        presentation: LOCAL_LLM_PRESENTATION,
        enabled: false,
        checkedAt,
        models: localLlmModelsFromConfig(config, settings.customModels),
        probe: {
          installed: true,
          version: null,
          status: "warning",
          auth: { status: "unknown" },
          message: "Local LLM is disabled.",
        },
      });
    }

    const result = yield* fetchModels(httpClient, config).pipe(
      Effect.match({
        onSuccess: (models) => ({
          models,
          probe: {
            installed: true,
            version: null,
            status: "ready",
            auth: { status: "authenticated" },
          } satisfies ProviderProbeResult,
        }),
        onFailure: (error) => ({
          models: [],
          probe: {
            installed: true,
            version: null,
            status: Schema.is(ModelListingUnsupportedError)(error) ? "warning" : "error",
            auth: { status: "unknown" },
            message: Schema.is(ModelListingUnsupportedError)(error)
              ? config.model.length > 0 || (settings.customModels?.length ?? 0) > 0
                ? "Model listing is unavailable; configured models remain selectable."
                : "Model listing is unavailable; configure a model name to use this endpoint."
              : String(error),
          } satisfies ProviderProbeResult,
        }),
      }),
    );

    return buildServerProvider({
      presentation: LOCAL_LLM_PRESENTATION,
      enabled: true,
      checkedAt,
      models: localLlmModelsFromConfig(config, settings.customModels, result.models),
      probe: result.probe,
    });
  });
}

export const LocalLlmDriver: ProviderDriver<LocalLlmSettings, LocalLlmDriverEnv> = {
  driverKind: DRIVER_KIND,
  metadata: {
    displayName: "LMCS Agent (Local / API)",
    supportsMultipleInstances: true,
  },
  configSchema: LocalLlmSettings,
  defaultConfig: (): LocalLlmSettings => decodeLocalLlmSettings({}),
  create: ({ instanceId, displayName, accentColor, enabled, config }) =>
    Effect.gen(function* () {
      const serverSettings = yield* ServerSettingsService;
      const fileSystem = yield* FileSystem.FileSystem;
      const httpClient = yield* HttpClient.HttpClient;
      const serverConfig = yield* ServerConfig;
      const continuationIdentity = defaultProviderContinuationIdentity({
        driverKind: DRIVER_KIND,
        instanceId,
      });

      const stampIdentity = withInstanceIdentity({
        instanceId,
        driverKind: DRIVER_KIND,
        displayName,
        accentColor,
        continuationGroupKey: continuationIdentity.continuationKey,
      });
      const effectiveConfig = {
        ...config,
        enabled,
      } satisfies LocalLlmSettings;

      const clientConfig: LocalLlmClientConfig = {
        baseUrl: effectiveConfig.baseUrl,
        apiKey: effectiveConfig.apiKey,
        model: effectiveConfig.model,
        apiFormat: effectiveConfig.apiFormat,
      };

      const adapter = yield* makeLocalLlmAdapter(effectiveConfig, {
        instanceId,
        attachments: {
          fileSystem,
          attachmentsDir: serverConfig.attachmentsDir,
        },
      });

      const textGeneration = makeLocalLlmTextGeneration(effectiveConfig, httpClient);

      const snapshotSettings = makeProviderSnapshotSettingsSource(effectiveConfig, serverSettings);

      const snapshot = yield* makeManagedServerProvider<ProviderSnapshotSettings<LocalLlmSettings>>(
        {
          resolveMaintenance: () =>
            Effect.succeed(
              makeManualOnlyProviderMaintenanceCapabilities({
                provider: DRIVER_KIND,
                packageName: null,
              }),
            ),
          getSettings: snapshotSettings.getSettings,
          streamSettings: snapshotSettings.streamSettings,
          haveSettingsChanged: haveProviderSnapshotSettingsChanged,
          initialSnapshot: () =>
            buildInitialLocalLlmSnapshot(effectiveConfig).pipe(Effect.map(stampIdentity)),
          checkProvider: checkLocalLlmStatus(httpClient, clientConfig, effectiveConfig).pipe(
            Effect.map(stampIdentity),
          ),
          enrichSnapshot: ({ snapshot: current, publishSnapshot }) => publishSnapshot(current),
        },
      ).pipe(
        Effect.mapError(
          (cause) =>
            new ProviderDriverError({
              driver: DRIVER_KIND,
              instanceId,
              detail: `Failed to build Local LLM snapshot: ${cause.message ?? String(cause)}`,
              cause,
            }),
        ),
      );

      return {
        instanceId,
        driverKind: DRIVER_KIND,
        continuationIdentity,
        displayName,
        accentColor,
        enabled,
        snapshot,
        adapter,
        textGeneration,
      } satisfies ProviderInstance;
    }),
};
