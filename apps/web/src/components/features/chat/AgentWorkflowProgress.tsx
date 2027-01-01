import { Button } from "~/components/ui/button";
import { useAtomCommand } from "~/state/use-atom-command";
import type { AgentWorkflowRunSummary, EnvironmentId, ProjectId, ThreadId } from "@lmcstools/core";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/unstable/reactivity";
import { useEffect, useState } from "react";
import { projectEnvironment } from "~/state/projects";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";

const statuses = {
  pending: "Aguardando",
  queued: "Na fila",
  running: "Em andamento",
  succeeded: "Concluído",
  failed: "Falhou",
  skipped: "Ignorado",
  cancelled: "Cancelado",
};
const roles = { plan: "Planejar", execute: "Executar", verify: "Verificar" };

export function AgentWorkflowProgress({
  environmentId,
  projectId,
  threadId,
}: {
  environmentId: EnvironmentId;
  projectId: ProjectId;
  threadId: ThreadId;
}) {
  const cancel = useAtomCommand(projectEnvironment.cancelAgentWorkflowRun, {
    reportFailure: false,
  });
  const [runs, setRuns] = useState<ReadonlyArray<AgentWorkflowRunSummary>>([]);
  const query = useAtomQueryRunner(projectEnvironment.agentWorkflowRuns, { reportFailure: false });
  const event = useAtomValue(
    projectEnvironment.agentWorkflowRunEvents({ environmentId, input: { projectId } }),
  );
  useEffect(() => {
    let active = true;
    setRuns([]);
    void query({ environmentId, input: { projectId, afterSequence: 0, limit: 100 } }).then(
      (result) => {
        if (active && result._tag === "Success")
          setRuns((current) => {
            const merged = new Map(result.value.runs.map((run) => [run.id, run]));
            for (const run of current) {
              const prior = merged.get(run.id);
              if (!prior || run.updatedAt >= prior.updatedAt) merged.set(run.id, run);
            }
            return [...merged.values()];
          });
      },
    );
    return () => {
      active = false;
    };
  }, [query, environmentId, projectId]);
  useEffect(() => {
    if (!AsyncResult.isSuccess(event)) return;
    const update = event.value;
    setRuns((current) => {
      const prior = current.find((run) => run.id === update.id);
      return prior && prior.updatedAt > update.updatedAt
        ? current
        : [...current.filter((run) => run.id !== update.id), update];
    });
  }, [event]);
  const run = runs
    .filter(
      (item) =>
        item.projectId === projectId &&
        (item.id.startsWith(`chat-${threadId}-`) ||
          item.steps.some((step) => step.threadId === threadId)),
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  if (!run) return null;
  return (
    <details className="mb-2 rounded-lg border border-border px-3 py-2 text-xs" open>
      <summary className="cursor-pointer font-medium">
        Etapas dos agentes · {statuses[run.status]}
      </summary>
      <ol
        className="mt-2 flex flex-wrap gap-x-5 gap-y-2"
        aria-label="Andamento dos agentes"
        aria-live="polite"
      >
        {run.steps.map((step, index) => (
          <li key={step.id} aria-current={run.currentStepIndex === index ? "step" : undefined}>
            <span
              className={
                step.status === "running" ? "font-medium text-primary" : "text-muted-foreground"
              }
            >
              {step.role ? roles[step.role] : step.name} · {statuses[step.status]}
            </span>
            {step.verification ? (
              <span className="block">
                {step.verification === "approved" ? "Aprovado" : "Correções solicitadas"}
              </span>
            ) : null}
            {step.error ? <p className="text-destructive">{step.error}</p> : null}
            {step.status === "succeeded" && step.output ? (
              <details className="mt-1 max-w-lg">
                <summary className="cursor-pointer text-muted-foreground">Ver resultado</summary>
                <p className="mt-1 whitespace-pre-wrap text-foreground">{step.output}</p>
              </details>
            ) : null}
          </li>
        ))}
      </ol>
      {run.status === "running" || run.status === "queued" ? (
        <Button
          size="xs"
          variant="ghost"
          onClick={() => void cancel({ environmentId, input: { projectId, runId: run.id } })}
        >
          Cancelar execução
        </Button>
      ) : null}
    </details>
  );
}
