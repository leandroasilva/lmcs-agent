import { useEffect, useMemo, useState } from "react";
import { ArchiveIcon, ArchiveRestoreIcon, PlusIcon, Trash2Icon } from "lucide-react";
import type { AgentProfile, AgentWorkflow, AgentWorkflowStep } from "@lmcstools/core";
import { randomUUID } from "../../../lib/utils";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { Textarea } from "../../ui/textarea";

type WorkflowDraft = Pick<AgentWorkflow, "name" | "description" | "steps">;

function makeStep(agentProfileId: string): AgentWorkflowStep {
  return { id: randomUUID(), name: "Etapa", agentProfileId, task: "" };
}

function restoreWorkflow(workflow: AgentWorkflow): AgentWorkflow {
  const { archivedAt: _archivedAt, ...rest } = workflow;
  return rest;
}

export function AgentWorkflowsPanel({
  workflows,
  agents,
  onChange,
}: {
  workflows: readonly AgentWorkflow[];
  agents: readonly AgentProfile[];
  onChange: (workflows: AgentWorkflow[]) => void;
}) {
  const activeAgents = useMemo(() => agents.filter((agent) => !agent.archivedAt), [agents]);
  const [showArchived, setShowArchived] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<WorkflowDraft>({
    name: "",
    description: "",
    steps: activeAgents[0] ? [makeStep(activeAgents[0].id)] : [],
  });
  const visible = workflows.filter((workflow) => Boolean(workflow.archivedAt) === showArchived);

  useEffect(() => {
    if (!editingId && draft.steps.length === 0 && activeAgents[0]) {
      setDraft((current) => ({ ...current, steps: [makeStep(activeAgents[0]!.id)] }));
    }
  }, [activeAgents, draft.steps.length, editingId]);

  const reset = () => {
    setEditingId(null);
    setDraft({
      name: "",
      description: "",
      steps: activeAgents[0] ? [makeStep(activeAgents[0].id)] : [],
    });
  };

  const edit = (workflow: AgentWorkflow) => {
    setEditingId(workflow.id);
    setDraft({
      name: workflow.name,
      description: workflow.description,
      steps: [...workflow.steps],
    });
  };

  const save = () => {
    if (
      !draft.name.trim() ||
      draft.steps.length === 0 ||
      draft.steps.some((step) => !step.task.trim())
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

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(320px,0.9fr)]">
      <section className="space-y-3" aria-label="Workflows">
        <div className="flex items-center gap-1" role="group" aria-label="Filtro de workflows">
          <Button
            size="sm"
            variant={showArchived ? "ghost" : "secondary"}
            onClick={() => setShowArchived(false)}
          >
            Ativos
          </Button>
          <Button
            size="sm"
            variant={showArchived ? "secondary" : "ghost"}
            onClick={() => setShowArchived(true)}
          >
            Arquivados
          </Button>
        </div>
        {visible.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border p-6 text-sm text-muted-foreground">
            {showArchived
              ? "Nenhum workflow arquivado."
              : "Nenhum workflow definido. Crie uma sequência manual de etapas e escolha um agente para cada uma."}
          </div>
        ) : (
          visible.map((workflow) => (
            <article key={workflow.id} className="rounded-lg border border-border p-4">
              <div className="flex items-start justify-between gap-3">
                <button
                  className="min-w-0 text-left"
                  disabled={showArchived}
                  onClick={() => edit(workflow)}
                >
                  <h2 className="font-medium">{workflow.name}</h2>
                  {workflow.description ? (
                    <p className="mt-1 text-sm text-muted-foreground">{workflow.description}</p>
                  ) : null}
                  <p className="mt-2 text-xs text-muted-foreground">
                    Manual · {workflow.steps.length} etapas
                  </p>
                </button>
                <div className="flex shrink-0">
                  <Button
                    aria-label={`${showArchived ? "Restaurar" : "Arquivar"} ${workflow.name}`}
                    size="icon-sm"
                    variant="ghost"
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
                    aria-label={`Excluir ${workflow.name}`}
                    size="icon-sm"
                    variant="ghost"
                    onClick={() => onChange(workflows.filter((item) => item.id !== workflow.id))}
                  >
                    <Trash2Icon />
                  </Button>
                </div>
              </div>
              <ol className="mt-3 space-y-1 border-l border-border pl-3 text-xs text-muted-foreground">
                {workflow.steps.map((step) => (
                  <li key={step.id}>
                    <span className="font-medium text-foreground">{step.name}</span> ·{" "}
                    {agents.find((agent) => agent.id === step.agentProfileId)?.name ??
                      "Agente indisponível"}
                  </li>
                ))}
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
          <h2 className="font-medium">{editingId ? "Editar workflow" : "Novo workflow manual"}</h2>
          {editingId ? (
            <Button type="button" size="sm" variant="ghost" onClick={reset}>
              Cancelar
            </Button>
          ) : null}
        </div>
        {activeAgents.length === 0 ? (
          <p className="rounded-md border border-border p-3 text-sm text-muted-foreground">
            Crie ou restaure um agente antes de montar um workflow.
          </p>
        ) : (
          <>
            <label className="block space-y-1.5 text-sm">
              Nome
              <Input
                required
                maxLength={120}
                value={draft.name}
                onChange={(event) => setDraft({ ...draft, name: event.target.value })}
              />
            </label>
            <label className="block space-y-1.5 text-sm">
              Descrição
              <Input
                maxLength={500}
                value={draft.description}
                onChange={(event) => setDraft({ ...draft, description: event.target.value })}
              />
            </label>
            <div className="space-y-3">
              {draft.steps.map((step, index) => (
                <fieldset key={step.id} className="space-y-3 rounded-md border border-border p-3">
                  <div className="flex items-center justify-between gap-2">
                    <Input
                      aria-label={`Nome da etapa ${index + 1}`}
                      maxLength={120}
                      value={step.name}
                      onChange={(event) => updateStep(step.id, { name: event.target.value })}
                    />
                    {draft.steps.length > 1 ? (
                      <Button
                        type="button"
                        aria-label={`Remover etapa ${index + 1}`}
                        size="icon-sm"
                        variant="ghost"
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
                    <SelectTrigger aria-label={`Agente da etapa ${index + 1}`}>
                      <SelectValue placeholder="Selecione agente" />
                    </SelectTrigger>
                    <SelectPopup>
                      {activeAgents.map((agent) => (
                        <SelectItem key={agent.id} value={agent.id}>
                          {agent.name}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                  <Textarea
                    aria-label={`Tarefa da etapa ${index + 1}`}
                    required
                    maxLength={8_000}
                    placeholder="Descreva o trabalho desta etapa"
                    value={step.task}
                    onChange={(event) => updateStep(step.id, { task: event.target.value })}
                  />
                </fieldset>
              ))}
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={draft.steps.length >= 20}
                onClick={() =>
                  setDraft({ ...draft, steps: [...draft.steps, makeStep(activeAgents[0]!.id)] })
                }
              >
                <PlusIcon /> Adicionar etapa
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Gatilho manual. A execução e o histórico ainda não estão disponíveis.
            </p>
            <Button
              className="w-full"
              type="submit"
              disabled={
                !draft.name.trim() ||
                draft.steps.length === 0 ||
                draft.steps.some((step) => !step.task.trim())
              }
            >
              {editingId ? "Salvar workflow" : "Criar workflow"}
            </Button>
          </>
        )}
      </form>
    </div>
  );
}
