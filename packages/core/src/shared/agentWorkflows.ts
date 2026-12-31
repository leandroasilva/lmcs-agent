import type {
  AgentProfile,
  AgentWorkflow,
  AgentWorkflowStep,
  ServerSettingsPatch,
} from "../contracts/settings.ts";

/** Remove a profile without leaving workflows that point at missing agents. */
export function removeAgentProfileFromSettings(
  settings: Pick<
    ServerSettingsPatch,
    "agentProfiles" | "agentWorkflows" | "defaultAgentWorkflowId"
  >,
  profileId: string,
): {
  readonly agentProfiles: ReadonlyArray<AgentProfile>;
  readonly agentWorkflows: ReadonlyArray<AgentWorkflow>;
  readonly defaultAgentWorkflowId?: string | null;
} {
  const agentProfiles = (settings.agentProfiles ?? []).filter(
    (profile) => profile.id !== profileId,
  );
  const replacement = agentProfiles[0];
  const agentWorkflows = replacement
    ? (settings.agentWorkflows ?? []).map((workflow) => ({
        ...workflow,
        steps: workflow.steps.map((step) =>
          step.agentProfileId === profileId ? { ...step, agentProfileId: replacement.id } : step,
        ),
      }))
    : [];
  return {
    agentProfiles,
    agentWorkflows,
    ...(settings.defaultAgentWorkflowId &&
    !agentWorkflows.some((workflow) => workflow.id === settings.defaultAgentWorkflowId)
      ? { defaultAgentWorkflowId: null }
      : {}),
  };
}

/** Update a workflow step's agent and role without mutating saved settings. */
export function updateAgentWorkflowStep(
  workflow: AgentWorkflow,
  stepId: string,
  patch: Partial<Pick<AgentWorkflowStep, "agentProfileId" | "role" | "task" | "name">>,
): AgentWorkflow {
  return {
    ...workflow,
    steps: workflow.steps.map((step) => (step.id === stepId ? { ...step, ...patch } : step)),
  };
}

/** Set the verifier retry budget, bounded to the supported workflow range. */
export function setAgentWorkflowVerificationRetryLimit(
  workflow: AgentWorkflow,
  retryLimit: number,
): AgentWorkflow {
  return { ...workflow, verificationRetryLimit: Math.max(0, Math.min(5, Math.trunc(retryLimit))) };
}

export type AgentWorkflowStepLaunchability =
  | { readonly status: "ready"; readonly agent: AgentProfile }
  | {
      readonly status:
        | "workflow-archived"
        | "workflow-disabled"
        | "step-missing"
        | "task-empty"
        | "agent-unavailable"
        | "agent-archived";
    };

/** Resolve a workspace default without returning deleted or foreign-workspace workflows. */
export function resolveDefaultAgentWorkflowId(input: {
  readonly agentWorkspaces: ReadonlyArray<{
    readonly id: string;
    readonly defaultWorkflowId?: string | null;
  }>;
  readonly agentWorkflows: ReadonlyArray<AgentWorkflow>;
  readonly defaultAgentWorkflowId?: string | null;
  readonly workspaceId?: string | undefined;
}): string | undefined {
  const workspaceDefault = input.workspaceId
    ? input.agentWorkspaces.find((workspace) => workspace.id === input.workspaceId)
        ?.defaultWorkflowId
    : undefined;
  const workspaceWorkflow = input.agentWorkflows.find(
    (workflow) => workflow.id === workspaceDefault && workflow.workspaceId === input.workspaceId,
  );
  if (workspaceWorkflow) return workspaceWorkflow.id;
  const globalWorkflow = input.agentWorkflows.find(
    (workflow) =>
      workflow.id === input.defaultAgentWorkflowId &&
      (!input.workspaceId || !workflow.workspaceId || workflow.workspaceId === input.workspaceId),
  );
  return globalWorkflow?.id;
}

/** Shared manual-launch guard for the web and mobile workflow surfaces. */
export function resolveAgentWorkflowStepLaunchability(input: {
  readonly workflow: AgentWorkflow;
  readonly step: AgentWorkflowStep;
  readonly agentProfiles: ReadonlyArray<AgentProfile>;
}): AgentWorkflowStepLaunchability {
  const { workflow, step, agentProfiles } = input;
  if (workflow.archivedAt) return { status: "workflow-archived" };
  if (workflow.enabled === false) return { status: "workflow-disabled" };
  if (!workflow.steps.some((candidate) => candidate.id === step.id)) {
    return { status: "step-missing" };
  }
  if (!step.task.trim()) return { status: "task-empty" };
  const agent = agentProfiles.find((profile) => profile.id === step.agentProfileId);
  if (!agent) return { status: "agent-unavailable" };
  if (agent.archivedAt) return { status: "agent-archived" };
  return { status: "ready", agent };
}
