import type { AgentWorkflow, AgentProfile } from "@lmcstools/core";
import { EnvironmentId, ProjectId, ProviderInstanceId } from "@lmcstools/core";
import { Button } from "~/components/ui/button";

import { Input } from "~/components/ui/input";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";
import { SettingsSection } from "./settingsLayout";
import { useProjects } from "~/state/entities";
import { projectEnvironment } from "~/state/projects";
import { useAtomCommand } from "~/state/use-atom-command";
import { useCallback, useEffect, useState } from "react";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";
import { AsyncResult } from "effect/unstable/reactivity";
import { useAtomValue } from "@effect/atom-react";
import { useSettingsScope } from "./SettingsScopeContext";

type AgentWorkflowRunSummary = import("@lmcstools/core").AgentWorkflowRunSummary;

function mergeAgentWorkflowRunSummaries(
  current: ReadonlyArray<AgentWorkflowRunSummary>,
  updates: ReadonlyArray<AgentWorkflowRunSummary>,
): ReadonlyArray<AgentWorkflowRunSummary> {
  const byId = new Map(current.map((run) => [run.id, run]));
  for (const run of updates) {
    const existing = byId.get(run.id);
    if (!existing || existing.updatedAt <= run.updatedAt) byId.set(run.id, run);
  }
  return [...byId.values()].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

function updateStep(
  workflow: AgentWorkflow,
  stepId: string,
  patch: Partial<
    Pick<AgentWorkflow["steps"][number], "name" | "role" | "agentProfileId" | "modelSelection">
  >,
): AgentWorkflow {
  return {
    ...workflow,
    steps: workflow.steps.map((step) => (step.id === stepId ? { ...step, ...patch } : step)),
  };
}

function workflowRoleError(workflow: AgentWorkflow): string | null {
  const roles = workflow.steps.flatMap((step) => (step.role ? [step.role] : []));
  if (roles.length === 0) return null;
  if (roles.filter((role) => role === "execute").length !== 1)
    return "Configure exactly one Execute step.";
  if (roles.filter((role) => role === "verify").length !== 1)
    return "Configure exactly one Verify step.";
  if (roles.filter((role) => role === "plan").length > 1) return "Configure at most one Plan step.";
  return null;
}

function WorkflowRunEvents({
  environmentId,
  projectId,
  onRun,
}: {
  environmentId: ReturnType<typeof EnvironmentId.make>;
  projectId: ReturnType<typeof ProjectId.make>;
  onRun: (run: import("@lmcstools/core").AgentWorkflowRunSummary) => void;
}) {
  const eventResult = useAtomValue(
    projectEnvironment.agentWorkflowRunEvents({ environmentId, input: { projectId } }),
  );
  useEffect(() => {
    if (AsyncResult.isSuccess(eventResult)) onRun(eventResult.value);
  }, [eventResult, onRun]);
  return null;
}

export function AgentWorkflowSettingsPanel() {
  const settings = useScopedSettings();
  const { environment } = useSettingsScope();
  const updateSettings = useUpdateScopedSettings();
  const projects = useProjects();
  const startWorkflow = useAtomCommand(projectEnvironment.startAgentWorkflowRun, {
    reportFailure: false,
  });
  const retryWorkflow = useAtomCommand(projectEnvironment.retryAgentWorkflowRun, {
    reportFailure: false,
  });
  const resumeWorkflow = useAtomCommand(projectEnvironment.resumeAgentWorkflowRun, {
    reportFailure: false,
  });
  const cancelWorkflow = useAtomCommand(projectEnvironment.cancelAgentWorkflowRun, {
    reportFailure: false,
  });
  const queryRuns = useAtomQueryRunner(projectEnvironment.agentWorkflowRuns, {
    reportFailure: false,
  });
  const [projectId, setProjectId] = useState("");
  const [runMessage, setRunMessage] = useState("");
  const [runs, setRuns] = useState<ReadonlyArray<AgentWorkflowRunSummary>>([]);
  const [runsLoading, setRunsLoading] = useState(false);
  const agentProfiles = settings.agentProfiles;
  const agentWorkflows = settings.agentWorkflows;
  const receiveRun = useCallback(
    (run: AgentWorkflowRunSummary) =>
      setRuns((current) => mergeAgentWorkflowRunSummaries(current, [run])),
    [],
  );
  const [environmentPart, projectPart] = projectId.split(":");
  const selectedEnvironmentId = environmentPart ? EnvironmentId.make(environmentPart) : null;
  const selectedProjectId = projectPart ? ProjectId.make(projectPart) : null;
  const refreshRuns = useCallback(async () => {
    if (!selectedEnvironmentId || !selectedProjectId) {
      setRuns([]);
      return;
    }
    setRunsLoading(true);
    const result = await queryRuns({
      environmentId: selectedEnvironmentId,
      input: { projectId: selectedProjectId, afterSequence: 0, limit: 100 },
    });
    setRunsLoading(false);
    if (result._tag === "Success")
      setRuns((current) => mergeAgentWorkflowRunSummaries(current, result.value.runs));
  }, [queryRuns, selectedEnvironmentId, selectedProjectId]);
  useEffect(() => {
    void refreshRuns();
  }, [refreshRuns]);
  return (
    <SettingsSection title="Agent workflows">
      <label className="grid gap-1 border-b border-border/50 px-4 py-3 text-xs text-muted-foreground">
        Default team for new chats
        <select
          className="h-9 rounded-md border border-input bg-background px-2 text-sm"
          value={settings.defaultAgentWorkflowId ?? ""}
          onChange={(event) =>
            void updateSettings({ defaultAgentWorkflowId: event.target.value || null })
          }
        >
          <option value="">No automatic team</option>
          {agentWorkflows.map((workflow) => (
            <option key={workflow.id} value={workflow.id}>
              {workflow.name}
            </option>
          ))}
        </select>
      </label>
      {selectedEnvironmentId && selectedProjectId ? (
        <WorkflowRunEvents
          environmentId={selectedEnvironmentId}
          projectId={selectedProjectId}
          onRun={receiveRun}
        />
      ) : null}
      <div className="space-y-3 border-b border-border/50 px-4 py-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-medium">Agent profiles</h3>
          <Button
            size="xs"
            variant="outline"
            disabled={agentProfiles.length >= 100}
            onClick={() => {
              const id = `agent-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
              void updateSettings({
                agentProfiles: [
                  ...settings.agentProfiles,
                  {
                    id,
                    name: "New agent",
                    description: "",
                    instructions: "Follow the assigned role and report your result clearly.",
                  },
                ],
              });
            }}
          >
            Add agent
          </Button>
        </div>
        {settings.agentProfiles.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            Create an agent profile before adding a workflow.
          </p>
        ) : null}
        {agentProfiles.map((profile) => (
          <div key={profile.id} className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Input
              aria-label={`${profile.name} profile name`}
              value={profile.name}
              onChange={(event) =>
                void updateSettings({
                  agentProfiles: settings.agentProfiles.map((item) =>
                    item.id === profile.id ? { ...item, name: event.target.value } : item,
                  ),
                })
              }
            />
            <select
              aria-label={`${profile.name} provider instance`}
              className="h-9 rounded-md border border-input bg-background px-2 text-sm"
              value={profile.modelSelection?.instanceId ?? profile.providerInstanceId ?? ""}
              onChange={(event) =>
                void updateSettings({
                  agentProfiles: settings.agentProfiles.map((item) => {
                    if (item.id !== profile.id) return item;
                    const value = event.target.value.trim();
                    const { providerInstanceId: _previous, ...rest } = item;
                    if (!value) {
                      return rest;
                    }
                    const instanceId = ProviderInstanceId.make(value);
                    return {
                      ...rest,
                      providerInstanceId: instanceId,
                      ...((item.modelSelection?.model ?? item.model)
                        ? {
                            modelSelection: {
                              instanceId,
                              model: item.modelSelection?.model ?? item.model!,
                              ...(item.modelSelection?.options
                                ? { options: item.modelSelection.options }
                                : {}),
                            },
                          }
                        : {}),
                    };
                  }),
                })
              }
            >
              <option value="">Choose provider instance…</option>
              {Object.keys(settings.providerInstances).map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </select>
            <Input
              aria-label={`${profile.name} model`}
              list={`${profile.id}-models`}
              value={profile.modelSelection?.model ?? profile.model ?? ""}
              onChange={(event) =>
                void updateSettings({
                  agentProfiles: settings.agentProfiles.map((item) =>
                    item.id === profile.id
                      ? {
                          ...item,
                          model: event.target.value,
                          ...(item.modelSelection
                            ? {
                                modelSelection: {
                                  ...item.modelSelection,
                                  model: event.target.value,
                                },
                              }
                            : {}),
                          ...(item.providerInstanceId && !item.modelSelection
                            ? {
                                modelSelection: {
                                  instanceId: item.providerInstanceId,
                                  model: event.target.value,
                                },
                              }
                            : {}),
                        }
                      : item,
                  ),
                })
              }
            />
            <datalist id={`${profile.id}-models`}>
              {(
                environment?.serverConfig?.providers.find(
                  (provider) => provider.instanceId === profile.providerInstanceId,
                )?.models ?? []
              ).map((model) => (
                <option key={model.slug} value={model.slug}>
                  {model.name ?? model.slug}
                </option>
              ))}
            </datalist>
            {(
              environment?.serverConfig?.providers
                .find((provider) => provider.instanceId === profile.providerInstanceId)
                ?.models.find(
                  (model) => model.slug === (profile.modelSelection?.model ?? profile.model),
                )?.capabilities?.optionDescriptors ?? []
            ).map((descriptor) => {
              const selected = profile.modelSelection?.options?.find(
                (option) => option.id === descriptor.id,
              )?.value;
              const setOption = (value: string | boolean) => {
                if (
                  !profile.providerInstanceId ||
                  !(profile.modelSelection?.model ?? profile.model)
                )
                  return;
                void updateSettings({
                  agentProfiles: settings.agentProfiles.map((item) =>
                    item.id !== profile.id
                      ? item
                      : {
                          ...item,
                          modelSelection: {
                            instanceId: item.providerInstanceId!,
                            model: item.modelSelection?.model ?? item.model!,
                            options: [
                              ...(item.modelSelection?.options ?? []).filter(
                                (option) => option.id !== descriptor.id,
                              ),
                              { id: descriptor.id, value },
                            ],
                          },
                        },
                  ),
                });
              };
              return descriptor.type === "select" ? (
                <label key={descriptor.id} className="grid gap-1 text-xs text-muted-foreground">
                  {descriptor.label}
                  <select
                    aria-label={`${profile.name} ${descriptor.label}`}
                    className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                    value={
                      typeof selected === "string" ? selected : (descriptor.currentValue ?? "")
                    }
                    onChange={(event) => setOption(event.target.value)}
                  >
                    {descriptor.options.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <label
                  key={descriptor.id}
                  className="flex items-center gap-2 text-xs text-muted-foreground"
                >
                  <input
                    aria-label={`${profile.name} ${descriptor.label}`}
                    type="checkbox"
                    checked={
                      typeof selected === "boolean" ? selected : descriptor.currentValue === true
                    }
                    onChange={(event) => setOption(event.target.checked)}
                  />
                  {descriptor.label}
                </label>
              );
            })}
            <textarea
              aria-label={`${profile.name} instructions`}
              className="min-h-20 rounded-md border border-input bg-background px-3 py-2 text-sm"
              value={profile.instructions}
              onChange={(event) =>
                void updateSettings({
                  agentProfiles: settings.agentProfiles.map((item) =>
                    item.id === profile.id ? { ...item, instructions: event.target.value } : item,
                  ),
                })
              }
            />
            <Button
              size="xs"
              variant="ghost"
              onClick={() =>
                void updateSettings({
                  agentProfiles: settings.agentProfiles.filter((item) => item.id !== profile.id),
                  agentWorkflows: settings.agentWorkflows
                    .map((workflow) => ({
                      ...workflow,
                      steps: workflow.steps.filter((step) => step.agentProfileId !== profile.id),
                    }))
                    .filter((workflow) => workflow.steps.length > 0),
                })
              }
            >
              Remove agent
            </Button>
          </div>
        ))}
      </div>
      <div className="px-4 py-2">
        <Button
          size="xs"
          variant="outline"
          disabled={agentProfiles.length === 0 || agentWorkflows.length >= 100}
          onClick={() => {
            const id = `workflow-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
            const firstProfile = agentProfiles[0];
            if (!firstProfile) return;
            const agentProfileId = firstProfile.id;
            void updateSettings({
              agentWorkflows: [
                ...settings.agentWorkflows,
                {
                  id,
                  name: "New agent team",
                  description: "",
                  trigger: "manual",
                  enabled: true,
                  verificationRetryLimit: 1,
                  steps: [
                    {
                      id: `${id}-plan`,
                      name: "Plan",
                      agentProfileId,
                      task: "Analyze the user request and produce an implementation plan.",
                      role: "plan",
                    },
                    {
                      id: `${id}-execute`,
                      name: "Execute",
                      agentProfileId,
                      task: "Implement the requested changes.",
                      role: "execute",
                    },
                    {
                      id: `${id}-verify`,
                      name: "Verify",
                      agentProfileId,
                      task: "Verify the implementation against the request and report a JSON decision.",
                      role: "verify",
                    },
                  ],
                },
              ],
            });
          }}
        >
          Create agent team
        </Button>
      </div>
      {agentWorkflows.length === 0 ? (
        <p className="px-4 py-3 text-sm text-muted-foreground">No workflows configured.</p>
      ) : null}
      {agentWorkflows.map((workflow) => (
        <div key={workflow.id} className="space-y-3 border-t border-border/50 px-4 py-3">
          {workflowRoleError(workflow) ? (
            <p className="text-xs text-destructive">{workflowRoleError(workflow)}</p>
          ) : null}
          <div className="flex gap-2">
            <Input
              aria-label="Workflow name"
              value={workflow.name}
              onChange={(event) =>
                void updateSettings({
                  agentWorkflows: settings.agentWorkflows.map((item) =>
                    item.id === workflow.id ? { ...item, name: event.target.value } : item,
                  ),
                })
              }
            />
            <Button
              size="xs"
              variant="ghost"
              onClick={() =>
                void updateSettings({
                  agentWorkflows: settings.agentWorkflows.filter((item) => item.id !== workflow.id),
                  agentWorkspaces: settings.agentWorkspaces.map((workspace) =>
                    workspace.defaultWorkflowId === workflow.id
                      ? { ...workspace, defaultWorkflowId: null }
                      : workspace,
                  ),
                })
              }
            >
              Remove team
            </Button>
          </div>
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            Verification retries (0–5)
            <Input
              aria-label={`${workflow.name} verification retries`}
              type="number"
              min={0}
              max={5}
              className="w-20"
              value={workflow.verificationRetryLimit ?? 1}
              onChange={(event) =>
                void updateSettings({
                  agentWorkflows: settings.agentWorkflows.map((item) =>
                    item.id === workflow.id
                      ? {
                          ...item,
                          verificationRetryLimit: Math.max(
                            0,
                            Math.min(5, Math.trunc(Number(event.target.value))),
                          ),
                        }
                      : item,
                  ),
                })
              }
            />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Project for agent workflow"
              className="h-9 min-w-48 rounded-md border border-input bg-background px-2 text-sm"
              value={projectId}
              onChange={(event) => setProjectId(event.target.value)}
            >
              <option value="">Choose project…</option>
              {projects.map((project) => (
                <option
                  key={`${project.environmentId}:${project.id}`}
                  value={`${project.environmentId}:${project.id}`}
                >
                  {project.title}
                </option>
              ))}
            </select>
            <Button
              size="xs"
              variant="outline"
              disabled={
                !projectId ||
                workflowRoleError(workflow) !== null ||
                runs.some(
                  (run) =>
                    run.workflowId === workflow.id &&
                    (run.status === "queued" || run.status === "running"),
                )
              }
              onClick={() => {
                const [environmentId, rawProjectId] = projectId.split(":");
                if (!environmentId || !rawProjectId) return;
                void startWorkflow({
                  environmentId: EnvironmentId.make(environmentId),
                  input: {
                    projectId: ProjectId.make(rawProjectId),
                    workflowId: workflow.id,
                    runId: `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
                  },
                }).then(async (result) => {
                  setRunMessage(
                    result._tag === "Success" ? "Workflow queued." : "Could not start workflow.",
                  );
                  await refreshRuns();
                });
              }}
            >
              Run workflow
            </Button>
            {runMessage ? (
              <span role="status" className="text-xs text-muted-foreground">
                {runMessage}
              </span>
            ) : null}
          </div>
          {selectedProjectId && selectedEnvironmentId ? (
            <div className="space-y-1 border-t border-border/40 pt-2">
              <p className="text-xs font-medium">Recent runs {runsLoading ? "· loading" : ""}</p>
              {runs
                .filter((run) => run.workflowId === workflow.id)
                .map((run) => (
                  <div key={run.id} className="flex flex-wrap items-center gap-2 text-xs">
                    <span>
                      {run.status} ·{" "}
                      {run.steps.filter((step) => step.status === "succeeded").length}/
                      {run.steps.length} steps
                    </span>
                    {run.currentStepIndex !== null && run.steps[run.currentStepIndex]?.name ? (
                      <span className="text-muted-foreground">
                        · {run.steps[run.currentStepIndex]?.name}
                      </span>
                    ) : null}
                    <div className="w-full ps-2 text-muted-foreground">
                      {run.steps.map((step) => (
                        <p key={step.id}>
                          {step.name}: {step.status}
                          {step.verification ? ` · ${step.verification}` : ""}
                          {step.verification === "changes-requested" && step.output
                            ? ` · ${step.output}`
                            : ""}
                        </p>
                      ))}
                    </div>
                    {run.status === "queued" || run.status === "running" ? (
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() =>
                          void cancelWorkflow({
                            environmentId: selectedEnvironmentId,
                            input: { projectId: run.projectId, runId: run.id },
                          }).then(refreshRuns)
                        }
                      >
                        Cancel
                      </Button>
                    ) : null}
                    {run.status === "failed" ? (
                      <>
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() =>
                            void retryWorkflow({
                              environmentId: selectedEnvironmentId,
                              input: {
                                projectId: run.projectId,
                                sourceRunId: run.id,
                                runId: `retry-${Date.now().toString(36)}`,
                              },
                            }).then(refreshRuns)
                          }
                        >
                          Retry
                        </Button>
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() =>
                            void resumeWorkflow({
                              environmentId: selectedEnvironmentId,
                              input: {
                                projectId: run.projectId,
                                sourceRunId: run.id,
                                runId: `resume-${Date.now().toString(36)}`,
                              },
                            }).then(refreshRuns)
                          }
                        >
                          Resume
                        </Button>
                      </>
                    ) : null}
                  </div>
                ))}
              {!runsLoading && runs.filter((run) => run.workflowId === workflow.id).length === 0 ? (
                <p className="text-xs text-muted-foreground">No runs for this team yet.</p>
              ) : null}
            </div>
          ) : null}
          {workflow.steps.map((step) => (
            <div key={step.id} className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <Input
                aria-label={`${step.name} name`}
                value={step.name}
                onChange={(event) =>
                  void updateSettings({
                    agentWorkflows: settings.agentWorkflows.map((item) =>
                      item.id === workflow.id
                        ? updateStep(item, step.id, { name: event.target.value })
                        : item,
                    ),
                  })
                }
              />
              <select
                aria-label={`${step.name} role`}
                className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                value={step.role ?? "execute"}
                onChange={(event) =>
                  void updateSettings({
                    agentWorkflows: settings.agentWorkflows.map((item) =>
                      item.id === workflow.id
                        ? updateStep(item, step.id, {
                            role: event.target.value as "plan" | "execute" | "verify",
                          })
                        : item,
                    ),
                  })
                }
              >
                <option value="plan">Plan</option>
                <option value="execute">Execute</option>
                <option value="verify">Verify</option>
              </select>
              <select
                aria-label={`${step.name} agent and model`}
                className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                value={step.agentProfileId}
                onChange={(event) =>
                  void updateSettings({
                    agentWorkflows: settings.agentWorkflows.map((item) =>
                      item.id === workflow.id
                        ? updateStep(item, step.id, { agentProfileId: event.target.value })
                        : item,
                    ),
                  })
                }
              >
                {agentProfiles.map((profile) => (
                  <option key={profile.id} value={profile.id}>
                    {profile.name} ·{" "}
                    {profile.modelSelection?.model ?? profile.model ?? "default model"}
                  </option>
                ))}
              </select>
              <select
                aria-label={`${step.name} provider`}
                className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                value={
                  step.modelSelection?.instanceId ??
                  settings.agentProfiles.find((profile) => profile.id === step.agentProfileId)
                    ?.modelSelection?.instanceId ??
                  settings.agentProfiles.find((profile) => profile.id === step.agentProfileId)
                    ?.providerInstanceId ??
                  ""
                }
                onChange={(event) => {
                  const instanceId = ProviderInstanceId.make(event.target.value);
                  const provider = environment?.serverConfig?.providers.find(
                    (item) => item.instanceId === instanceId,
                  );
                  const model = provider?.models[0]?.slug ?? "";
                  void updateSettings({
                    agentWorkflows: settings.agentWorkflows.map((item) =>
                      item.id === workflow.id
                        ? updateStep(item, step.id, { modelSelection: { instanceId, model } })
                        : item,
                    ),
                  });
                }}
              >
                {(environment?.serverConfig?.providers ?? []).map((provider) => (
                  <option key={provider.instanceId} value={provider.instanceId}>
                    {provider.displayName}
                  </option>
                ))}
              </select>
              {(() => {
                const stepProviderId =
                  step.modelSelection?.instanceId ??
                  settings.agentProfiles.find((profile) => profile.id === step.agentProfileId)
                    ?.modelSelection?.instanceId ??
                  settings.agentProfiles.find((profile) => profile.id === step.agentProfileId)
                    ?.providerInstanceId;
                const provider = environment?.serverConfig?.providers.find(
                  (item) => item.instanceId === stepProviderId,
                );
                const model =
                  step.modelSelection?.model ??
                  settings.agentProfiles.find((profile) => profile.id === step.agentProfileId)
                    ?.modelSelection?.model ??
                  settings.agentProfiles.find((profile) => profile.id === step.agentProfileId)
                    ?.model ??
                  "";
                return provider ? (
                  <select
                    aria-label={`${step.name} model`}
                    className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                    value={model}
                    onChange={(event) =>
                      void updateSettings({
                        agentWorkflows: settings.agentWorkflows.map((item) =>
                          item.id === workflow.id
                            ? updateStep(item, step.id, {
                                modelSelection: {
                                  instanceId: provider.instanceId,
                                  model: event.target.value,
                                },
                              })
                            : item,
                        ),
                      })
                    }
                  >
                    {provider.models.map((entry) => (
                      <option key={entry.slug} value={entry.slug}>
                        {entry.name ?? entry.slug}
                      </option>
                    ))}
                  </select>
                ) : null;
              })()}
              <Input
                aria-label={`${step.name} task`}
                value={step.task}
                onChange={(event) =>
                  void updateSettings({
                    agentWorkflows: settings.agentWorkflows.map((item) =>
                      item.id === workflow.id
                        ? {
                            ...item,
                            steps: item.steps.map((candidate) =>
                              candidate.id === step.id
                                ? { ...candidate, task: event.target.value }
                                : candidate,
                            ),
                          }
                        : item,
                    ),
                  })
                }
              />
              <Button
                size="xs"
                variant="ghost"
                disabled={workflow.steps.length <= 1}
                onClick={() =>
                  void updateSettings({
                    agentWorkflows: settings.agentWorkflows.map((item) =>
                      item.id === workflow.id
                        ? {
                            ...item,
                            steps: item.steps.filter((candidate) => candidate.id !== step.id),
                          }
                        : item,
                    ),
                  })
                }
              >
                Remove step
              </Button>
            </div>
          ))}
          <Button
            size="xs"
            variant="outline"
            disabled={workflow.steps.length >= 20 || settings.agentProfiles.length === 0}
            onClick={() => {
              const firstProfile = settings.agentProfiles[0];
              if (!firstProfile) return;
              const id = `step-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
              void updateSettings({
                agentWorkflows: settings.agentWorkflows.map((item) =>
                  item.id === workflow.id
                    ? {
                        ...item,
                        steps: [
                          ...item.steps,
                          {
                            id,
                            name: "New step",
                            agentProfileId: firstProfile.id,
                            task: "Complete this workflow step.",
                            role: "execute",
                          },
                        ],
                      }
                    : item,
                ),
              });
            }}
          >
            Add step
          </Button>
        </div>
      ))}
    </SettingsSection>
  );
}
