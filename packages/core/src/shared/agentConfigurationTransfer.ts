import {
  AgentConfigurationExport,
  type AgentConfigurationExport as AgentConfigurationExportType,
  type AgentWorkflow,
} from "../contracts/settings.js";
import * as Schema from "effect/Schema";

const decodeBundle = Schema.decodeUnknownSync(AgentConfigurationExport);
export const MAX_AGENT_CONFIGURATION_IMPORT_BYTES = 5 * 1024 * 1024;
export type AgentConfigurationImportResult = AgentConfigurationExportType & {
  readonly clearedProjectReferences: number;
};

export function parseAgentConfigurationImport(
  input: unknown,
  existing: { profileIds: ReadonlySet<string>; workflowIds: ReadonlySet<string> },
  createId: () => string,
  validProjectIds?: ReadonlySet<string>,
): AgentConfigurationImportResult {
  const bundle = Array.isArray(input)
    ? decodeBundle({ version: 1, profiles: input, workflows: [] })
    : decodeBundle(input);
  const importedProfileIds = new Set<string>();
  for (const profile of bundle.profiles) {
    if (importedProfileIds.has(profile.id)) throw new Error("Duplicate agent profile id");
    importedProfileIds.add(profile.id);
  }
  const importedWorkflowIds = new Set<string>();
  for (const workflow of bundle.workflows) {
    if (importedWorkflowIds.has(workflow.id)) throw new Error("Duplicate workflow id");
    importedWorkflowIds.add(workflow.id);
  }

  const profileIds = new Set(existing.profileIds);
  const profileIdMap = new Map<string, string>();
  let clearedProjectReferences = 0;
  const profiles = bundle.profiles.map((profile) => {
    let id = profile.id;
    if (profileIds.has(id)) {
      do id = createId();
      while (profileIds.has(id));
    }
    profileIds.add(id);
    profileIdMap.set(profile.id, id);
    if (profile.projectId && validProjectIds && !validProjectIds.has(profile.projectId)) {
      clearedProjectReferences += 1;
      const { projectId: _projectId, ...portableProfile } = profile;
      return { ...portableProfile, id };
    }
    return { ...profile, id };
  });
  const workflowIds = new Set(existing.workflowIds);
  const workflows: AgentWorkflow[] = bundle.workflows.map((workflow) => {
    let id = workflow.id;
    if (workflowIds.has(id)) {
      do id = createId();
      while (workflowIds.has(id));
    }
    workflowIds.add(id);
    return {
      ...workflow,
      id,
      steps: workflow.steps.map((step) => {
        const agentProfileId = profileIdMap.get(step.agentProfileId) ?? step.agentProfileId;
        if (!profileIds.has(agentProfileId)) {
          throw new Error("Workflow references an unknown agent profile");
        }
        return { ...step, agentProfileId };
      }),
    };
  });
  return { version: 1, profiles, workflows, clearedProjectReferences };
}
