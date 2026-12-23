/**
 * QoderTextGeneration — Text generation layer using the Qoder CLI.
 *
 * Spawns `qoder -p "prompt" --output-format stream-json` for each generation request,
 * parses the NDJSON result, and decodes it against the caller-supplied schema.
 *
 * @module QoderTextGeneration
 */
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ChildProcess, ChildProcessSpawner } from "effect/unstable/process";
import { resolveSpawnCommand } from "@lmcstools/core/shell";

import { type ModelSelection, type QoderSettings, TextGenerationError } from "@lmcstools/core";
import { sanitizeBranchFragment, sanitizeFeatureBranchName } from "@lmcstools/core/git";
import { extractJsonObject } from "@lmcstools/core/schemaJson";

import {
  BUNDLED_QODER_MODEL_CATALOG,
  resolveQoderCliModelName,
} from "../provider/QoderModelCatalog.ts";
import * as TextGeneration from "./TextGeneration.ts";
import {
  buildBranchNamePrompt,
  buildCommitMessagePrompt,
  buildPrContentPrompt,
  buildThreadTitlePrompt,
} from "./TextGenerationPrompts.ts";
import {
  sanitizeCommitSubject,
  sanitizePrTitle,
  sanitizeThreadTitle,
} from "./TextGenerationUtils.ts";
import { spawnAndCollect } from "../provider/providerSnapshot.ts";

const decodeJsonUnknown = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

function buildQoderAuthEnv(
  config: QoderSettings,
  environment?: NodeJS.ProcessEnv,
): Record<string, string | undefined> {
  const pat =
    config.personalAccessToken?.trim() || environment?.QODER_PERSONAL_ACCESS_TOKEN?.trim();
  if (pat) {
    return { QODER_PERSONAL_ACCESS_TOKEN: pat };
  }
  return {};
}

/**
 * Build a QoderTextGeneration service closure bound to a specific
 * QoderSettings payload.
 */
export const makeQoderTextGeneration = Effect.fn("makeQoderTextGeneration")(function* (
  qoderSettings: QoderSettings,
  environment?: NodeJS.ProcessEnv,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

  const runQoder = <S extends Schema.Top>(params: {
    operation:
      | "generateCommitMessage"
      | "generatePrContent"
      | "generateBranchName"
      | "generateThreadTitle";
    cwd: string;
    prompt: string;
    outputSchemaJson: S;
    modelSelection: ModelSelection;
  }) =>
    Effect.gen(function* () {
      const binaryPath = qoderSettings.binaryPath?.trim() || "qoder";
      const authEnv = buildQoderAuthEnv(qoderSettings, environment);
      const resolvedModel = params.modelSelection.model
        ? resolveQoderCliModelName(BUNDLED_QODER_MODEL_CATALOG, params.modelSelection.model)
        : undefined;

      const args = [
        "-p",
        params.prompt,
        "--output-format",
        "stream-json",
        "--permission-mode",
        "bypass_permissions",
        "--max-turns",
        "1",
        ...(resolvedModel ? ["-m", resolvedModel] : []),
      ];

      const spawnCommand = yield* resolveSpawnCommand(binaryPath, args, {
        env: { ...process.env, ...authEnv },
      });

      const result = yield* spawnAndCollect(
        binaryPath,
        ChildProcess.make(spawnCommand.command, spawnCommand.args, {
          env: { ...process.env, ...authEnv },
          cwd: params.cwd,
          shell: spawnCommand.shell,
        }),
      ).pipe(
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
        Effect.catchTags({
          PlatformError: (error) =>
            Effect.fail(
              new TextGenerationError({
                operation: params.operation,
                detail: `Failed to spawn Qoder CLI: ${error.message ?? String(error)}`,
                cause: error,
              }),
            ),
          ProviderCommandNotFoundError: (error) =>
            Effect.fail(
              new TextGenerationError({
                operation: params.operation,
                detail: `Qoder CLI not found: ${error.binaryPath}`,
              }),
            ),
        }),
      );

      if (result.code !== 0) {
        return yield* new TextGenerationError({
          operation: params.operation,
          detail: `Qoder CLI exited with code ${result.code}: ${result.stderr.slice(0, 500)}`,
        });
      }

      const rawOutput = result.stdout.trim();
      if (!rawOutput) {
        return yield* new TextGenerationError({
          operation: params.operation,
          detail: "Qoder CLI returned no output.",
        });
      }

      // Parse the JSON result from the output
      const lines = rawOutput.split("\n");
      let resultText: string | null = null;

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;
        const parsed = decodeJsonUnknown(trimmed);
        if (Option.isSome(parsed)) {
          const value = parsed.value;
          if (typeof value === "object" && value !== null) {
            const parsed = value as Record<string, unknown>;
            if (
              parsed.type === "result" &&
              parsed.subtype === "success" &&
              typeof parsed.result === "string"
            ) {
              resultText = parsed.result;
            }
          }
        }
      }

      // Fallback: try to parse the entire output as JSON
      if (!resultText) {
        const parsed = decodeJsonUnknown(rawOutput);
        if (Option.isSome(parsed)) {
          const value = parsed.value;
          if (typeof value === "object" && value !== null) {
            const parsedResult = (value as Record<string, unknown>).result;
            if (typeof parsedResult === "string") resultText = parsedResult;
          }
        }
      }

      // Fallback: use raw output as the result text
      if (!resultText) {
        resultText = rawOutput;
      }

      const decodeOutput = Schema.decodeEffect(Schema.fromJsonString(params.outputSchemaJson));
      return yield* decodeOutput(extractJsonObject(resultText)).pipe(
        Effect.catchTags({
          SchemaError: (cause) =>
            Effect.fail(
              new TextGenerationError({
                operation: params.operation,
                detail: "Qoder returned invalid structured output.",
                cause,
              }),
            ),
        }),
      );
    });

  const generateCommitMessage: TextGeneration.TextGeneration["Service"]["generateCommitMessage"] =
    Effect.fn("QoderTextGeneration.generateCommitMessage")(function* (input) {
      const { prompt, outputSchema } = buildCommitMessagePrompt({
        branch: input.branch,
        stagedSummary: input.stagedSummary,
        stagedPatch: input.stagedPatch,
        includeBranch: input.includeBranch === true,
        policy: input.policy,
      });

      const generated = yield* runQoder({
        operation: "generateCommitMessage",
        cwd: input.cwd,
        prompt,
        outputSchemaJson: outputSchema,
        modelSelection: input.modelSelection,
      });

      return {
        subject: sanitizeCommitSubject(generated.subject),
        body: generated.body.trim(),
        ...("branch" in generated && typeof generated.branch === "string"
          ? { branch: sanitizeFeatureBranchName(generated.branch) }
          : {}),
      };
    });

  const generatePrContent: TextGeneration.TextGeneration["Service"]["generatePrContent"] =
    Effect.fn("QoderTextGeneration.generatePrContent")(function* (input) {
      const { prompt, outputSchema } = buildPrContentPrompt({
        baseBranch: input.baseBranch,
        headBranch: input.headBranch,
        commitSummary: input.commitSummary,
        diffSummary: input.diffSummary,
        diffPatch: input.diffPatch,
        policy: input.policy,
        changeRequestTemplate: input.changeRequestTemplate,
      });

      const generated = yield* runQoder({
        operation: "generatePrContent",
        cwd: input.cwd,
        prompt,
        outputSchemaJson: outputSchema,
        modelSelection: input.modelSelection,
      });

      return {
        title: sanitizePrTitle(generated.title),
        body: generated.body.trim(),
      };
    });

  const generateBranchName: TextGeneration.TextGeneration["Service"]["generateBranchName"] =
    Effect.fn("QoderTextGeneration.generateBranchName")(function* (input) {
      const { prompt, outputSchema } = buildBranchNamePrompt({
        message: input.message,
        attachments: input.attachments,
      });

      const generated = yield* runQoder({
        operation: "generateBranchName",
        cwd: input.cwd,
        prompt,
        outputSchemaJson: outputSchema,
        modelSelection: input.modelSelection,
      });

      return {
        branch: sanitizeBranchFragment(generated.branch),
      };
    });

  const generateThreadTitle: TextGeneration.TextGeneration["Service"]["generateThreadTitle"] =
    Effect.fn("QoderTextGeneration.generateThreadTitle")(function* (input) {
      const { prompt, outputSchema } = buildThreadTitlePrompt({
        message: input.message,
        previousTitle: input.previousTitle,
        linkedContext: input.linkedContext,
        attachments: input.attachments,
      });

      const generated = yield* runQoder({
        operation: "generateThreadTitle",
        cwd: input.cwd,
        prompt,
        outputSchemaJson: outputSchema,
        modelSelection: input.modelSelection,
      });

      return {
        title: sanitizeThreadTitle(generated.title),
        ...(generated.needsRefinement ? { needsRefinement: true } : {}),
      };
    });

  return {
    generateCommitMessage,
    generatePrContent,
    generateBranchName,
    generateThreadTitle,
  } satisfies TextGeneration.TextGeneration["Service"];
});
