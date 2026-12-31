import * as Schema from "effect/Schema";

import {
  IsoDateTime,
  NonNegativeInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ProviderInstanceId } from "./providerInstance.ts";
import { ModelSelection } from "./model.ts";
import type { AgentProfile, AgentWorkflow } from "./settings.ts";

/** Durable workflow execution status, separate from the editable definition. */
export const AgentWorkflowRunStatus = Schema.Literals([
  "queued",
  "running",
  "succeeded",
  "failed",
  "cancelled",
]);
export type AgentWorkflowRunStatus = typeof AgentWorkflowRunStatus.Type;

export const AgentWorkflowRunStepStatus = Schema.Literals([
  "pending",
  "running",
  "succeeded",
  "failed",
  "skipped",
  "cancelled",
]);
export type AgentWorkflowRunStepStatus = typeof AgentWorkflowRunStepStatus.Type;

export const AgentWorkflowRunStepSummary = Schema.Struct({
  id: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  agentProfileId: TrimmedNonEmptyString,
  status: AgentWorkflowRunStepStatus,
  role: Schema.optional(Schema.Literals(["plan", "execute", "verify"])),
  verification: Schema.optional(Schema.Literals(["approved", "changes-requested"])),
  output: Schema.optional(Schema.String.check(Schema.isMaxLength(32_000))),
  threadId: Schema.optional(Schema.String),
  error: Schema.optional(Schema.String),
  startedAt: Schema.optional(IsoDateTime),
  finishedAt: Schema.optional(IsoDateTime),
});
export type AgentWorkflowRunStepSummary = typeof AgentWorkflowRunStepSummary.Type;

/** A compact public snapshot of one step's progress; provider output stays in its thread. */
export const AgentWorkflowRunStep = Schema.Struct({
  id: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  agentProfileId: TrimmedNonEmptyString,
  task: Schema.String.check(Schema.isMaxLength(8_000)),
  agentInstructions: Schema.String.check(Schema.isMaxLength(32_000)),
  providerInstanceId: Schema.optional(ProviderInstanceId),
  model: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
  modelSelection: Schema.optional(ModelSelection),
  /** `verify` steps produce a structured approval decision consumed by the reactor. */
  role: Schema.optional(Schema.Literals(["plan", "execute", "verify"])),
  verification: Schema.optional(Schema.Literals(["approved", "changes-requested"])),
  output: Schema.optional(Schema.String.check(Schema.isMaxLength(32_000))),
  status: AgentWorkflowRunStepStatus,
  threadId: Schema.optional(Schema.String),
  error: Schema.optional(Schema.String),
  startedAt: Schema.optional(IsoDateTime),
  finishedAt: Schema.optional(IsoDateTime),
});
export type AgentWorkflowRunStep = typeof AgentWorkflowRunStep.Type;

/** Persisted execution summary, independent from later edits to its definition. */
export const AgentWorkflowRun = Schema.Struct({
  id: TrimmedNonEmptyString,
  projectId: ProjectId,
  workflowId: TrimmedNonEmptyString,
  workflowName: TrimmedNonEmptyString,
  request: Schema.optional(Schema.String.check(Schema.isMaxLength(32_000))),
  retryLimit: Schema.optional(NonNegativeInt),
  verificationRetries: Schema.optional(NonNegativeInt),
  status: AgentWorkflowRunStatus,
  currentStepIndex: Schema.NullOr(NonNegativeInt),
  steps: Schema.Array(AgentWorkflowRunStep),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  finishedAt: Schema.optional(IsoDateTime),
});
export type AgentWorkflowRun = typeof AgentWorkflowRun.Type;

/** Safe, lightweight Runs list item without task or agent instruction text. */
export const AgentWorkflowRunSummary = Schema.Struct({
  id: TrimmedNonEmptyString,
  projectId: ProjectId,
  workflowId: TrimmedNonEmptyString,
  workflowName: TrimmedNonEmptyString,
  status: AgentWorkflowRunStatus,
  currentStepIndex: Schema.NullOr(NonNegativeInt),
  steps: Schema.Array(AgentWorkflowRunStepSummary),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  finishedAt: Schema.optional(IsoDateTime),
});
export type AgentWorkflowRunSummary = typeof AgentWorkflowRunSummary.Type;

export function summarizeAgentWorkflowRun(run: AgentWorkflowRun): AgentWorkflowRunSummary {
  return {
    id: run.id,
    projectId: run.projectId,
    workflowId: run.workflowId,
    workflowName: run.workflowName,
    status: run.status,
    currentStepIndex: run.currentStepIndex,
    steps: run.steps.map((step) => ({
      id: step.id,
      name: step.name,
      agentProfileId: step.agentProfileId,
      status: step.status,
      ...(step.role ? { role: step.role } : {}),
      ...(step.verification ? { verification: step.verification } : {}),
      ...(step.output ? { output: step.output } : {}),
      ...(step.threadId ? { threadId: step.threadId } : {}),
      ...(step.error ? { error: step.error } : {}),
      ...(step.startedAt ? { startedAt: step.startedAt } : {}),
      ...(step.finishedAt ? { finishedAt: step.finishedAt } : {}),
    })),
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
    ...(run.finishedAt ? { finishedAt: run.finishedAt } : {}),
  };
}

/** Create a clean run from a persisted snapshot, preserving the original step configuration. */
export function retryAgentWorkflowRun(
  source: AgentWorkflowRun,
  input: { readonly id: string; readonly createdAt: string },
): AgentWorkflowRun {
  return {
    id: input.id,
    projectId: source.projectId,
    workflowId: source.workflowId,
    workflowName: source.workflowName,
    ...(source.request ? { request: source.request } : {}),
    ...(source.retryLimit !== undefined ? { retryLimit: source.retryLimit } : {}),
    status: "queued",
    currentStepIndex: 0,
    steps: source.steps.map((step) => ({
      id: step.id,
      name: step.name,
      agentProfileId: step.agentProfileId,
      task: step.task,
      agentInstructions: step.agentInstructions,
      ...(step.providerInstanceId ? { providerInstanceId: step.providerInstanceId } : {}),
      ...(step.model ? { model: step.model } : {}),
      ...(step.modelSelection ? { modelSelection: step.modelSelection } : {}),
      ...(step.role ? { role: step.role } : {}),
      status: "pending",
    })),
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
  };
}

/** Resume a failed or cancelled snapshot at its first unfinished step. */
export function resumeAgentWorkflowRun(
  source: AgentWorkflowRun,
  input: { readonly id: string; readonly createdAt: string },
): AgentWorkflowRun | undefined {
  if (source.status !== "failed" && source.status !== "cancelled") return undefined;
  const currentStepIndex = source.steps.findIndex((step) => step.status !== "succeeded");
  if (currentStepIndex < 0) return undefined;
  return {
    id: input.id,
    projectId: source.projectId,
    workflowId: source.workflowId,
    workflowName: source.workflowName,
    ...(source.request ? { request: source.request } : {}),
    ...(source.retryLimit !== undefined ? { retryLimit: source.retryLimit } : {}),
    status: "queued",
    currentStepIndex,
    steps: source.steps.map((step, index) =>
      index < currentStepIndex && step.status === "succeeded"
        ? step
        : {
            id: step.id,
            name: step.name,
            agentProfileId: step.agentProfileId,
            task: step.task,
            agentInstructions: step.agentInstructions,
            ...(step.providerInstanceId ? { providerInstanceId: step.providerInstanceId } : {}),
            ...(step.model ? { model: step.model } : {}),
            ...(step.modelSelection ? { modelSelection: step.modelSelection } : {}),
            ...(step.role ? { role: step.role } : {}),
            status: "pending" as const,
          },
    ),
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
  };
}

export const AgentWorkflowRunEvent = Schema.Union([
  Schema.Struct({ type: Schema.Literal("run.started"), at: IsoDateTime }),
  Schema.Struct({
    type: Schema.Literal("step.started"),
    stepId: TrimmedNonEmptyString,
    threadId: ThreadId,
    at: IsoDateTime,
  }),
  Schema.Struct({
    type: Schema.Literal("step.succeeded"),
    stepId: TrimmedNonEmptyString,
    output: Schema.optional(Schema.String.check(Schema.isMaxLength(32_000))),
    verification: Schema.optional(Schema.Literals(["approved", "changes-requested"])),
    at: IsoDateTime,
  }),
  Schema.Struct({
    type: Schema.Literal("step.failed"),
    stepId: TrimmedNonEmptyString,
    error: Schema.String,
    at: IsoDateTime,
  }),
  Schema.Struct({ type: Schema.Literal("run.cancelled"), at: IsoDateTime }),
]);
export type AgentWorkflowRunEvent = typeof AgentWorkflowRunEvent.Type;

export type AgentWorkflowRunTransition =
  | { readonly ok: true; readonly run: AgentWorkflowRun }
  | { readonly ok: false; readonly reason: "invalid-transition" | "step-not-current" };

export type AgentWorkflowRunPreparation =
  | { readonly ok: true; readonly run: AgentWorkflowRun }
  | {
      readonly ok: false;
      readonly reason:
        | "workflow-archived"
        | "workflow-disabled"
        | "agent-unavailable"
        | "agent-archived"
        | "ambiguous-role";
      readonly stepId?: string;
    };

/** Accept only a complete JSON decision object from a verifier response. */
export function parseAgentWorkflowVerification(
  output: string,
): { readonly decision: "approved" | "changes-requested"; readonly feedback?: string } | undefined {
  try {
    const value: unknown = JSON.parse(output.trim());
    if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
    const record = value as Record<string, unknown>;
    if (record.decision === "approved") return { decision: "approved" };
    if (
      record.decision === "changes-requested" &&
      typeof record.feedback === "string" &&
      record.feedback.trim()
    ) {
      return { decision: "changes-requested", feedback: record.feedback.trim() };
    }
    return undefined;
  } catch {
    return undefined;
  }
}

/** Snapshot an enabled workflow into a queued run using the selected profiles. */
export function prepareAgentWorkflowRun(input: {
  readonly id: string;
  readonly projectId: ProjectId;
  readonly workflow: AgentWorkflow;
  readonly agentProfiles: ReadonlyArray<AgentProfile>;
  readonly request?: string;
  readonly createdAt: string;
}): AgentWorkflowRunPreparation {
  const { workflow } = input;
  if (workflow.archivedAt) return { ok: false, reason: "workflow-archived" };
  if (workflow.enabled === false) return { ok: false, reason: "workflow-disabled" };
  const roleSteps = workflow.steps.filter((step) => step.role !== undefined);
  if (roleSteps.length > 0) {
    const counts = new Map<string, number>();
    for (const step of roleSteps) counts.set(step.role!, (counts.get(step.role!) ?? 0) + 1);
    if (
      (counts.get("execute") ?? 0) !== 1 ||
      (counts.get("verify") ?? 0) !== 1 ||
      (counts.get("plan") ?? 0) > 1
    ) {
      return { ok: false, reason: "ambiguous-role" };
    }
  }

  const steps: AgentWorkflowRunStep[] = [];
  for (const step of workflow.steps) {
    const agent = input.agentProfiles.find((profile) => profile.id === step.agentProfileId);
    if (!agent) return { ok: false, reason: "agent-unavailable", stepId: step.id };
    if (agent.archivedAt) return { ok: false, reason: "agent-archived", stepId: step.id };
    steps.push({
      id: step.id,
      name: step.name,
      agentProfileId: agent.id,
      task: step.task,
      agentInstructions: agent.instructions,
      ...((step.modelSelection?.instanceId ??
      agent.modelSelection?.instanceId ??
      agent.providerInstanceId)
        ? {
            providerInstanceId:
              step.modelSelection?.instanceId ??
              agent.modelSelection?.instanceId ??
              agent.providerInstanceId,
          }
        : {}),
      ...((step.modelSelection?.model ?? agent.modelSelection?.model ?? agent.model)
        ? { model: step.modelSelection?.model ?? agent.modelSelection?.model ?? agent.model }
        : {}),
      ...((step.modelSelection ?? agent.modelSelection)
        ? { modelSelection: step.modelSelection ?? agent.modelSelection }
        : {}),
      ...(step.role ? { role: step.role } : {}),
      status: "pending",
    });
  }

  return {
    ok: true,
    run: {
      id: input.id,
      projectId: input.projectId,
      workflowId: workflow.id,
      workflowName: workflow.name,
      ...(input.request?.trim() ? { request: input.request.trim().slice(0, 32_000) } : {}),
      retryLimit: workflow.verificationRetryLimit ?? 1,
      status: "queued",
      currentStepIndex: null,
      steps,
      createdAt: input.createdAt,
      updatedAt: input.createdAt,
    },
  };
}

/** Apply one persisted lifecycle event without mutating the prior snapshot. */
export function applyAgentWorkflowRunEvent(
  run: AgentWorkflowRun,
  event: AgentWorkflowRunEvent,
): AgentWorkflowRunTransition {
  if (event.type === "run.started") {
    const currentStepIndex = run.steps.findIndex((step) => step.status === "pending");
    if (run.status !== "queued" || currentStepIndex < 0) {
      return { ok: false, reason: "invalid-transition" };
    }
    return {
      ok: true,
      run: { ...run, status: "running", currentStepIndex, updatedAt: event.at },
    };
  }

  if (event.type === "run.cancelled") {
    if (run.status !== "queued" && run.status !== "running") {
      return { ok: false, reason: "invalid-transition" };
    }
    return {
      ok: true,
      run: {
        ...run,
        status: "cancelled",
        currentStepIndex: null,
        steps: run.steps.map((step) =>
          step.status === "pending" || step.status === "running"
            ? { ...step, status: "cancelled", finishedAt: event.at }
            : step,
        ),
        updatedAt: event.at,
        finishedAt: event.at,
      },
    };
  }

  if (run.status !== "running" || run.currentStepIndex === null) {
    return { ok: false, reason: "invalid-transition" };
  }
  const current = run.steps[run.currentStepIndex];
  if (!current || current.id !== event.stepId) {
    return { ok: false, reason: "step-not-current" };
  }

  if (event.type === "step.started") {
    if (current.status !== "pending") return { ok: false, reason: "invalid-transition" };
    return {
      ok: true,
      run: {
        ...run,
        steps: run.steps.map((step, index) =>
          index === run.currentStepIndex
            ? { ...step, status: "running", threadId: event.threadId, startedAt: event.at }
            : step,
        ),
        updatedAt: event.at,
      },
    };
  }

  if (current.status !== "running") return { ok: false, reason: "invalid-transition" };
  if (event.type === "step.succeeded") {
    const verification = current.role === "verify" ? event.verification : undefined;
    if (current.role === "verify" && verification === undefined) {
      return { ok: false, reason: "invalid-transition" };
    }
    const executeIndex = run.steps.findIndex((step) => step.role === "execute");
    const retries = run.verificationRetries ?? 0;
    const retryLimit = run.retryLimit ?? 1;
    if (verification === "changes-requested" && executeIndex >= 0 && retries < retryLimit) {
      return {
        ok: true,
        run: {
          ...run,
          currentStepIndex: executeIndex,
          verificationRetries: retries + 1,
          steps: run.steps.map((step, index) =>
            index === run.currentStepIndex
              ? {
                  ...step,
                  status: "succeeded",
                  verification,
                  ...(event.output !== undefined ? { output: event.output } : {}),
                  finishedAt: event.at,
                }
              : index === executeIndex
                ? {
                    ...step,
                    status: "pending",
                    threadId: undefined,
                    startedAt: undefined,
                    finishedAt: undefined,
                    output: undefined,
                  }
                : step,
          ),
          updatedAt: event.at,
        },
      };
    }
    if (verification === "changes-requested") {
      return {
        ok: true,
        run: {
          ...run,
          status: "failed",
          currentStepIndex: null,
          updatedAt: event.at,
          finishedAt: event.at,
          steps: run.steps.map((step, index) =>
            index === run.currentStepIndex
              ? {
                  ...step,
                  status: "failed",
                  verification,
                  ...(event.output !== undefined ? { output: event.output } : {}),
                  finishedAt: event.at,
                }
              : step,
          ),
        },
      };
    }
    const nextStepIndex = run.steps.findIndex(
      (step, index) => index > run.currentStepIndex! && step.status === "pending",
    );
    const complete = nextStepIndex < 0;
    return {
      ok: true,
      run: {
        ...run,
        status: complete ? "succeeded" : "running",
        currentStepIndex: complete ? null : nextStepIndex,
        steps: run.steps.map((step, index) =>
          index === run.currentStepIndex
            ? {
                ...step,
                status: "succeeded",
                ...(event.output !== undefined ? { output: event.output } : {}),
                ...(verification ? { verification } : {}),
                finishedAt: event.at,
              }
            : step,
        ),
        updatedAt: event.at,
        ...(complete ? { finishedAt: event.at } : {}),
      },
    };
  }

  return {
    ok: true,
    run: {
      ...run,
      status: "failed",
      currentStepIndex: null,
      steps: run.steps.map((step, index) =>
        index === run.currentStepIndex
          ? { ...step, status: "failed", error: event.error, finishedAt: event.at }
          : step.status === "pending"
            ? { ...step, status: "skipped", finishedAt: event.at }
            : step,
      ),
      updatedAt: event.at,
      finishedAt: event.at,
    },
  };
}
