import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  CopyPlusIcon,
  MessageSquareIcon,
  PowerIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import {
  resolveAgentWorkflowStepLaunchability,
  type AgentProfile,
  type AgentWorkspace,
  type AgentWorkflow,
  type AgentWorkflowStep,
} from "@lmcstools/core";
import { randomUUID } from "../../../lib/utils";
import { Button } from "../../ui/button";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../../ui/alert-dialog";
import { Input } from "../../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { Textarea } from "../../ui/textarea";
import { DEFAULT_AGENT_WORKSPACE_ID } from "./agentWorkspace";

type WorkflowDraft = Pick<AgentWorkflow, "name" | "description" | "steps" | "workspaceId">;

function makeStep(agentProfileId: string, name: string): AgentWorkflowStep {
  return { id: randomUUID(), name, agentProfileId, task: "" };
}

function restoreWorkflow(workflow: AgentWorkflow): AgentWorkflow {
  const { archivedAt: _archivedAt, ...rest } = workflow;
  return rest;
}

export function AgentWorkflowsPanel({
  workflows,
  agents,
  workspaceOptions,
  workspaceId,
  disabled = false,
  onChange,
  onOpenStep,
}: {
  workflows: readonly AgentWorkflow[];
  agents: readonly AgentProfile[];
  workspaceOptions: readonly AgentWorkspace[];
  workspaceId: string;
  disabled?: boolean;
  onChange: (workflows: AgentWorkflow[]) => void;
  onOpenStep?: (agentProfileId: string, task: string) => void;
}) {
  const { t } = useTranslation();
  const activeAgents = useMemo(() => agents.filter((agent) => !agent.archivedAt), [agents]);
  const workspaceAgents = useMemo(
    () =>
      activeAgents.filter(
        (agent) => (agent.workspaceId ?? DEFAULT_AGENT_WORKSPACE_ID) === workspaceId,
      ),
    [activeAgents, workspaceId],
  );
  const [showArchived, setShowArchived] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [pendingDeleteWorkflow, setPendingDeleteWorkflow] = useState<AgentWorkflow | null>(null);
  const [draft, setDraft] = useState<WorkflowDraft>({
    name: "",
    description: "",
    workspaceId,
    steps: workspaceAgents[0] ? [makeStep(workspaceAgents[0].id, t("agents.step"))] : [],
  });
  const draftAgents = useMemo(
    () =>
      activeAgents.filter(
        (agent) =>
          (agent.workspaceId ?? DEFAULT_AGENT_WORKSPACE_ID) === (draft.workspaceId ?? workspaceId),
      ),
    [activeAgents, draft.workspaceId, workspaceId],
  );
  const visible = workflows.filter((workflow) => Boolean(workflow.archivedAt) === showArchived);
  const hasUnavailableDraftAgent = draft.steps.some(
    (step) => !draftAgents.some((agent) => agent.id === step.agentProfileId),
  );
  const editingArchivedWorkflow = workflows.find(
    (workflow) => workflow.id === editingId,
  )?.archivedAt;

  const reset = () => {
    setEditingId(null);
    setDraft({
      name: "",
      description: "",
      workspaceId,
      steps: workspaceAgents[0] ? [makeStep(workspaceAgents[0].id, t("agents.step"))] : [],
    });
  };

  const edit = (workflow: AgentWorkflow) => {
    setEditingId(workflow.id);
    setDraft({
      name: workflow.name,
      description: workflow.description,
      workspaceId: workflow.workspaceId ?? workspaceId,
      steps: [...workflow.steps],
    });
  };

  const duplicate = (workflow: AgentWorkflow) => {
    if (disabled) return;
    const copy: AgentWorkflow = {
      id: randomUUID(),
      name: `${workflow.name} (${t("agents.copy")})`.slice(0, 120),
      description: workflow.description,
      trigger: "manual",
      enabled: true,
      workspaceId: workflow.workspaceId ?? workspaceId,
      steps: workflow.steps.map((step) => ({ ...step, id: randomUUID() })),
    };
    onChange([...workflows, copy]);
    setShowArchived(false);
    edit(copy);
  };

  const save = () => {
    if (disabled) return;
    if (
      !draft.name.trim() ||
      draft.steps.length === 0 ||
      draft.steps.some(
        (step) =>
          !step.task.trim() || !draftAgents.some((agent) => agent.id === step.agentProfileId),
      )
    ) {
      return;
    }
    const current = editingId ? workflows.find((workflow) => workflow.id === editingId) : undefined;
    const next: AgentWorkflow = {
      ...current,
      id: editingId ?? randomUUID(),
      name: draft.name.trim(),
      description: draft.description.trim(),
      trigger: "manual",
      enabled: current?.enabled ?? true,
      workspaceId: draft.workspaceId ?? workspaceId,
      steps: draft.steps.map((step) => ({
        ...step,
        name: step.name.trim(),
        task: step.task.trim(),
      })),
    };
    onChange(
      editingId
        ? workflows.map((workflow) => (workflow.id === editingId ? next : workflow))
        : [...workflows, next],
    );
    reset();
  };

  const updateStep = (stepId: string, update: Partial<AgentWorkflowStep>) => {
    setDraft((current) => ({
      ...current,
      steps: current.steps.map((step) => (step.id === stepId ? { ...step, ...update } : step)),
    }));
  };

  const moveStep = (index: number, direction: -1 | 1) => {
    const destination = index + direction;
    if (destination < 0 || destination >= draft.steps.length) return;
    const steps = [...draft.steps];
    [steps[index], steps[destination]] = [steps[destination]!, steps[index]!];
    setDraft({ ...draft, steps });
  };

  const confirmDeleteWorkflow = () => {
    if (disabled || !pendingDeleteWorkflow) return;
    onChange(workflows.filter((item) => item.id !== pendingDeleteWorkflow.id));
    if (editingId === pendingDeleteWorkflow.id) reset();
    setPendingDeleteWorkflow(null);
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(320px,0.9fr)]">
      <section className="space-y-3" aria-label={t("agents.workflows")}>
        <div className="rounded-lg border border-border bg-muted/40 p-3 text-sm text-muted-foreground">
          {t("agents.workflowSequentialExecution")}
        </div>
        <fieldset className="flex items-center gap-1" aria-label={t("agents.workflowFilter")}>
          <Button
            size="sm"
            variant={showArchived ? "ghost" : "secondary"}
            onClick={() => setShowArchived(false)}
            disabled={disabled}
          >
            {t("agents.active")}
          </Button>
          <Button
            size="sm"
            variant={showArchived ? "secondary" : "ghost"}
            onClick={() => setShowArchived(true)}
            disabled={disabled}
          >
            {t("agents.archived")}
          </Button>
        </fieldset>
        {visible.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border p-6 text-sm text-muted-foreground">
            {showArchived
              ? t("agents.archivedWorkflowsEmpty")
              : workflows.some((workflow) => workflow.archivedAt)
                ? t("agents.noActiveWorkflows")
                : t("agents.workflowsEmpty")}
          </div>
        ) : (
          visible.map((workflow) => (
            <article key={workflow.id} className="rounded-lg border border-border p-4">
              <div className="flex items-start justify-between gap-3">
                <button
                  className="min-w-0 text-left"
                  disabled={disabled}
                  onClick={() => edit(workflow)}
                >
                  <h2 className="font-medium">{workflow.name}</h2>
                  {workflow.description ? (
                    <p className="mt-1 text-sm text-muted-foreground">{workflow.description}</p>
                  ) : null}
                  <p className="mt-2 text-xs text-muted-foreground">
                    {t("agents.manual")} · {t("agents.stepCount", { count: workflow.steps.length })}
                  </p>
                  {workflow.enabled === false ? (
                    <p className="mt-1 text-xs text-muted-foreground">{t("agents.disabled")}</p>
                  ) : null}
                </button>
                <div className="flex shrink-0">
                  {!showArchived ? (
                    <>
                      <Button
                        aria-pressed={workflow.enabled !== false}
                        aria-label={t(
                          workflow.enabled === false
                            ? "agents.enableWorkflowNamed"
                            : "agents.disableWorkflowNamed",
                          { name: workflow.name },
                        )}
                        title={t(
                          workflow.enabled === false
                            ? "agents.enableWorkflowNamed"
                            : "agents.disableWorkflowNamed",
                          { name: workflow.name },
                        )}
                        size="icon-sm"
                        variant="ghost"
                        disabled={disabled}
                        onClick={() =>
                          onChange(
                            workflows.map((item) =>
                              item.id === workflow.id
                                ? { ...item, enabled: item.enabled === false }
                                : item,
                            ),
                          )
                        }
                      >
                        <PowerIcon />
                      </Button>
                      <Button
                        aria-label={t("agents.duplicateNamed", { name: workflow.name })}
                        size="icon-sm"
                        variant="ghost"
                        disabled={disabled}
                        onClick={() => duplicate(workflow)}
                      >
                        <CopyPlusIcon />
                      </Button>
                    </>
                  ) : null}
                  <Button
                    aria-label={t(
                      showArchived ? "agents.restoreWorkflowNamed" : "agents.archiveWorkflowNamed",
                      { name: workflow.name },
                    )}
                    size="icon-sm"
                    variant="ghost"
                    disabled={disabled}
                    onClick={() =>
                      onChange(
                        workflows.map((item) =>
                          item.id !== workflow.id
                            ? item
                            : showArchived
                              ? restoreWorkflow(item)
                              : { ...item, archivedAt: new Date().toISOString() },
                        ),
                      )
                    }
                  >
                    {showArchived ? <ArchiveRestoreIcon /> : <ArchiveIcon />}
                  </Button>
                  <Button
                    aria-label={t("agents.deleteWorkflowNamed", { name: workflow.name })}
                    size="icon-sm"
                    variant="ghost"
                    disabled={disabled}
                    onClick={() => setPendingDeleteWorkflow(workflow)}
                  >
                    <Trash2Icon />
                  </Button>
                </div>
              </div>
              <ol className="mt-3 space-y-2">
                {workflow.steps.map((step, index) => {
                  const agent = agents.find((item) => item.id === step.agentProfileId);
                  const launchability = resolveAgentWorkflowStepLaunchability({
                    workflow,
                    step,
                    agentProfiles: agents,
                  });
                  return (
                    <li key={step.id} className="relative flex items-start gap-3">
                      <span
                        aria-hidden="true"
                        className="grid size-6 shrink-0 place-items-center rounded-full border border-border bg-background text-2xs font-medium text-muted-foreground"
                      >
                        {index + 1}
                      </span>
                      <span className="min-w-0 flex-1 pt-0.5 text-xs text-muted-foreground">
                        <span className="mb-1 block text-3xs uppercase tracking-wide">
                          {t("agents.workflowStepPosition", {
                            current: index + 1,
                            total: workflow.steps.length,
                          })}
                        </span>
                        <span className="flex items-center justify-between gap-2">
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium text-foreground">
                              {step.name} · {agent?.name ?? t("agents.unavailableAgent")}
                              {agent?.archivedAt ? ` (${t("agents.archivedSuffix")})` : null}
                            </span>
                            {step.task.trim() ? (
                              <span className="mt-1 block line-clamp-2 text-muted-foreground">
                                {step.task}
                              </span>
                            ) : null}
                          </span>
                          <Button
                            aria-label={t("agents.openWorkflowStep", {
                              step: step.name,
                              agent: agent?.name ?? t("agents.unavailableAgent"),
                            })}
                            size="xs"
                            variant="ghost"
                            disabled={disabled || launchability.status !== "ready"}
                            onClick={() => onOpenStep?.(step.agentProfileId, step.task)}
                          >
                            <MessageSquareIcon />
                            {t("agents.openStepInChat")}
                          </Button>
                        </span>
                      </span>
                    </li>
                  );
                })}
              </ol>
            </article>
          ))
        )}
      </section>

      <form
        className="space-y-4 rounded-lg border border-border p-4"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-medium">
            {t(editingId ? "agents.editWorkflow" : "agents.newWorkflow")}
          </h2>
          {editingId ? (
            <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={reset}>
              {t("agents.cancel")}
            </Button>
          ) : null}
        </div>
        {editingArchivedWorkflow ? (
          <p className="rounded-md border border-border bg-muted/40 p-3 text-sm text-muted-foreground">
            {t("agents.editingArchivedWorkflow")}
          </p>
        ) : null}
        {draftAgents.length === 0 && !editingId ? (
          <p className="rounded-md border border-border p-3 text-sm text-muted-foreground">
            {t("agents.createOrRestoreAgent")}
          </p>
        ) : (
          <>
            <label htmlFor="agent-workflow-name" className="block space-y-1.5 text-sm">
              {t("agents.name")}
              <Input
                id="agent-workflow-name"
                required
                maxLength={120}
                value={draft.name}
                onChange={(event) => setDraft({ ...draft, name: event.target.value })}
              />
            </label>
            <label htmlFor="agent-workflow-description" className="block space-y-1.5 text-sm">
              {t("agents.descriptionLabel")}
              <Input
                id="agent-workflow-description"
                maxLength={500}
                value={draft.description}
                onChange={(event) => setDraft({ ...draft, description: event.target.value })}
              />
            </label>
            <label className="block space-y-1.5 text-sm">
              {t("agents.agentWorkspace")}
              <Select
                value={draft.workspaceId}
                onValueChange={(value) => value && setDraft({ ...draft, workspaceId: value })}
              >
                <SelectTrigger>
                  <SelectValue placeholder={t("agents.selectAgentWorkspace")} />
                </SelectTrigger>
                <SelectPopup>
                  {workspaceOptions.map((workspace) => (
                    <SelectItem key={workspace.id} value={workspace.id}>
                      {workspace.name}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </label>
            <div className="space-y-3">
              {draft.steps.map((step, index) => (
                <fieldset key={step.id} className="space-y-3 rounded-md border border-border p-3">
                  <div className="flex items-center gap-1">
                    <Input
                      className="min-w-0 flex-1"
                      aria-label={t("agents.nameOfStep", { step: index + 1 })}
                      maxLength={120}
                      value={step.name}
                      onChange={(event) => updateStep(step.id, { name: event.target.value })}
                    />
                    <Button
                      type="button"
                      aria-label={t("agents.moveStepUp", { step: index + 1 })}
                      size="icon-sm"
                      variant="ghost"
                      disabled={disabled || index === 0}
                      onClick={() => moveStep(index, -1)}
                    >
                      <ArrowUpIcon />
                    </Button>
                    <Button
                      type="button"
                      aria-label={t("agents.moveStepDown", { step: index + 1 })}
                      size="icon-sm"
                      variant="ghost"
                      disabled={disabled || index === draft.steps.length - 1}
                      onClick={() => moveStep(index, 1)}
                    >
                      <ArrowDownIcon />
                    </Button>
                    {draft.steps.length > 1 ? (
                      <Button
                        type="button"
                        aria-label={t("agents.removeStep", { step: index + 1 })}
                        size="icon-sm"
                        variant="ghost"
                        disabled={disabled}
                        onClick={() =>
                          setDraft({
                            ...draft,
                            steps: draft.steps.filter((item) => item.id !== step.id),
                          })
                        }
                      >
                        <Trash2Icon />
                      </Button>
                    ) : null}
                  </div>
                  <Select
                    value={step.agentProfileId}
                    onValueChange={(value) =>
                      value && updateStep(step.id, { agentProfileId: value })
                    }
                  >
                    <SelectTrigger
                      aria-label={t("agents.stepAgent", { step: index + 1 })}
                      disabled={disabled}
                    >
                      <SelectValue placeholder={t("agents.selectAgent")} />
                    </SelectTrigger>
                    <SelectPopup>
                      {!draftAgents.some((agent) => agent.id === step.agentProfileId) ? (
                        <SelectItem value={step.agentProfileId}>
                          {t("agents.unavailableAgent")}
                        </SelectItem>
                      ) : null}
                      {draftAgents.map((agent) => (
                        <SelectItem key={agent.id} value={agent.id}>
                          {agent.name}
                        </SelectItem>
                      ))}
                      {agents
                        .filter(
                          (agent) => Boolean(agent.archivedAt) && agent.id === step.agentProfileId,
                        )
                        .map((agent) => (
                          <SelectItem key={agent.id} value={agent.id}>
                            {agent.name} ({t("agents.archivedSuffix")})
                          </SelectItem>
                        ))}
                    </SelectPopup>
                  </Select>
                  <Textarea
                    aria-label={t("agents.stepTask", { step: index + 1 })}
                    required
                    disabled={disabled}
                    maxLength={8_000}
                    placeholder={t("agents.stepTaskPlaceholder")}
                    value={step.task}
                    onChange={(event) => updateStep(step.id, { task: event.target.value })}
                  />
                </fieldset>
              ))}
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={disabled || draft.steps.length >= 20 || draftAgents.length === 0}
                onClick={() => {
                  const firstActiveAgent = draftAgents[0];
                  if (!firstActiveAgent) return;
                  setDraft({
                    ...draft,
                    steps: [...draft.steps, makeStep(firstActiveAgent.id, t("agents.step"))],
                  });
                }}
              >
                <PlusIcon /> {t("agents.addStep")}
              </Button>
            </div>
            {hasUnavailableDraftAgent ? (
              <p className="text-xs text-muted-foreground">{t("agents.repairAgentReference")}</p>
            ) : null}
            {draftAgents.length === 0 ? (
              <p className="text-xs text-muted-foreground">{t("agents.needAgentForStep")}</p>
            ) : null}
            <p className="text-xs text-muted-foreground">{t("agents.manualTrigger")}</p>
            <Button
              className="w-full"
              type="submit"
              disabled={
                disabled ||
                !draft.name.trim() ||
                draft.steps.length === 0 ||
                draft.steps.some(
                  (step) =>
                    !step.task.trim() ||
                    !draftAgents.some((agent) => agent.id === step.agentProfileId),
                )
              }
            >
              {t(editingId ? "agents.saveWorkflow" : "agents.createWorkflow")}
            </Button>
          </>
        )}
      </form>
      <AlertDialog
        open={pendingDeleteWorkflow !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDeleteWorkflow(null);
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("agents.deleteWorkflowConfirmTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("agents.deleteWorkflowConfirmDescription", {
                name: pendingDeleteWorkflow?.name ?? "",
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              {t("agents.cancel")}
            </AlertDialogClose>
            <Button variant="destructive" disabled={disabled} onClick={confirmDeleteWorkflow}>
              {t("agents.confirmDeleteWorkflow")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </div>
  );
}
