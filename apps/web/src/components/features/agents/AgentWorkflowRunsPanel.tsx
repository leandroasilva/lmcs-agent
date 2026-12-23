import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/unstable/reactivity";
import { useTranslation } from "react-i18next";
import type {
  AgentWorkflow,
  AgentWorkflowRunSummary,
  EnvironmentId,
  ProjectId,
} from "@lmcstools/core";
import { ThreadId } from "@lmcstools/core";
import { useAtomCommand } from "~/state/use-atom-command";
import { projectEnvironment } from "~/state/projects";
import { randomUUID } from "../../../lib/utils";
import { formatEnvironmentQueryError } from "~/state/query";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";
import { scopeThreadRef } from "@lmcstools/client/environment";
import { buildThreadRouteParams } from "../../../threadRoutes";
import { Button } from "../../ui/button";

function mergeRunSummaries(
  current: AgentWorkflowRunSummary[],
  incoming: readonly AgentWorkflowRunSummary[],
) {
  const latestById = new Map(current.map((run) => [run.id, run]));
  let changed = false;
  for (const run of incoming) {
    const existing = latestById.get(run.id);
    if (!existing || run.updatedAt > existing.updatedAt) {
      latestById.set(run.id, run);
      changed = true;
    }
  }
  return changed ? [...latestById.values()] : current;
}

function WorkflowRunsForProject({
  environmentId,
  projectId,
  projectTitle,
  workflows,
}: {
  environmentId: EnvironmentId;
  projectId: ProjectId;
  projectTitle: string;
  workflows: readonly AgentWorkflow[];
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryRuns = useAtomQueryRunner(projectEnvironment.agentWorkflowRuns, {
    reportFailure: false,
  });
  const runEvent = useAtomValue(
    projectEnvironment.agentWorkflowRunEvents({ environmentId, input: { projectId } }),
  );
  const startRun = useAtomCommand(projectEnvironment.startAgentWorkflowRun, {
    reportFailure: false,
  });
  const retryRun = useAtomCommand(projectEnvironment.retryAgentWorkflowRun, {
    reportFailure: false,
  });
  const resumeRun = useAtomCommand(projectEnvironment.resumeAgentWorkflowRun, {
    reportFailure: false,
  });
  const cancelRun = useAtomCommand(projectEnvironment.cancelAgentWorkflowRun, {
    reportFailure: false,
  });
  const [startingWorkflowId, setStartingWorkflowId] = useState<string | null>(null);
  const [runFilter, setRunFilter] = useState<"all" | "active" | "finished">("all");
  const [runs, setRuns] = useState<AgentWorkflowRunSummary[]>([]);
  const [cursor, setCursor] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const requestInFlight = useRef(false);

  const loadPage = useCallback(
    async (afterSequence: number) => {
      if (requestInFlight.current) return;
      requestInFlight.current = true;
      setLoading(true);
      setError(null);
      try {
        const result = await queryRuns({
          environmentId,
          input: { projectId, afterSequence, limit: 500 },
        });
        if (result._tag === "Success") {
          setRuns((current) => mergeRunSummaries(current, result.value.runs));
          setCursor(result.value.nextSequence);
          setHasMore(result.value.hasMore);
        } else {
          setError(
            result._tag === "Failure"
              ? formatEnvironmentQueryError(result.cause)
              : t("agents.runsLoadFailedGeneric"),
          );
        }
      } catch {
        setError(t("agents.runsLoadFailedGeneric"));
      } finally {
        requestInFlight.current = false;
        setLoading(false);
      }
    },
    [environmentId, projectId, queryRuns, t],
  );

  const startWorkflow = async (workflow: AgentWorkflow) => {
    setStartingWorkflowId(workflow.id);
    setStartError(null);
    try {
      const result = await startRun({
        environmentId,
        input: { projectId, workflowId: workflow.id, runId: randomUUID() },
      });
      if (result._tag === "Success") {
        await loadPage(0);
      } else {
        setStartError(
          result._tag === "Failure"
            ? formatEnvironmentQueryError(result.cause)
            : t("agents.runStartFailedGeneric"),
        );
      }
    } catch {
      setStartError(t("agents.runStartFailedGeneric"));
    } finally {
      setStartingWorkflowId(null);
    }
  };

  const retryWorkflowRun = async (sourceRun: AgentWorkflowRunSummary) => {
    setStartingWorkflowId(sourceRun.workflowId);
    setStartError(null);
    try {
      const result = await retryRun({
        environmentId,
        input: {
          projectId,
          sourceRunId: sourceRun.id,
          runId: randomUUID(),
        },
      });
      if (result._tag === "Success") {
        await loadPage(cursor);
      } else {
        setStartError(
          result._tag === "Failure"
            ? formatEnvironmentQueryError(result.cause)
            : t("agents.runStartFailedGeneric"),
        );
      }
    } catch {
      setStartError(t("agents.runStartFailedGeneric"));
    } finally {
      setStartingWorkflowId(null);
    }
  };

  const cancelWorkflowRun = async (run: AgentWorkflowRunSummary) => {
    setStartingWorkflowId(run.workflowId);
    setStartError(null);
    try {
      const result = await cancelRun({
        environmentId,
        input: { projectId, runId: run.id },
      });
      if (result._tag !== "Success") {
        setStartError(
          result._tag === "Failure"
            ? formatEnvironmentQueryError(result.cause)
            : t("agents.runCancelFailed"),
        );
      }
    } catch {
      setStartError(t("agents.runCancelFailed"));
    } finally {
      setStartingWorkflowId(null);
    }
  };

  const resumeWorkflowRun = async (sourceRun: AgentWorkflowRunSummary) => {
    setStartingWorkflowId(sourceRun.workflowId);
    setStartError(null);
    try {
      const result = await resumeRun({
        environmentId,
        input: { projectId, sourceRunId: sourceRun.id, runId: randomUUID() },
      });
      if (result._tag === "Success") {
        await loadPage(cursor);
      } else {
        setStartError(
          result._tag === "Failure"
            ? formatEnvironmentQueryError(result.cause)
            : t("agents.runResumeFailed"),
        );
      }
    } catch {
      setStartError(t("agents.runResumeFailed"));
    } finally {
      setStartingWorkflowId(null);
    }
  };

  useEffect(() => {
    void loadPage(0);
  }, [loadPage]);

  useEffect(() => {
    if (!AsyncResult.isSuccess(runEvent)) return;
    const incoming = runEvent.value;
    setRuns((current) => mergeRunSummaries(current, [incoming]));
  }, [runEvent]);

  const hasActiveRuns = runs.some((run) => run.status === "queued" || run.status === "running");
  const visibleRuns = runs.filter((run) =>
    runFilter === "all"
      ? true
      : runFilter === "active"
        ? run.status === "queued" || run.status === "running"
        : run.status !== "queued" && run.status !== "running",
  );
  useEffect(() => {
    if (!hasActiveRuns) return;
    const timer = window.setTimeout(() => void loadPage(cursor), 5_000);
    return () => window.clearTimeout(timer);
  }, [cursor, hasActiveRuns, loadPage]);

  return (
    <section className="space-y-2" aria-label={projectTitle}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-medium">{projectTitle}</h2>
        {workflows
          .filter((workflow) => !workflow.archivedAt && workflow.enabled !== false)
          .map((workflow) => (
            <Button
              key={workflow.id}
              size="xs"
              variant="outline"
              disabled={startingWorkflowId !== null}
              onClick={() => void startWorkflow(workflow)}
            >
              {startingWorkflowId === workflow.id
                ? t("agents.startingWorkflow")
                : t("agents.runWorkflow", { name: workflow.name })}
            </Button>
          ))}
      </div>
      {startError ? (
        <p role="alert" className="text-sm text-destructive">
          {startError}
        </p>
      ) : null}
      {runs.length > 0 ? (
        <div role="group" aria-label={t("agents.filterRuns")} className="flex gap-1">
          {(["all", "active", "finished"] as const).map((filter) => (
            <Button
              key={filter}
              size="xs"
              variant={runFilter === filter ? "secondary" : "ghost"}
              aria-pressed={runFilter === filter}
              onClick={() => setRunFilter(filter)}
            >
              {t(`agents.runFilter.${filter}`)}
            </Button>
          ))}
        </div>
      ) : null}
      {loading && runs.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("agents.runsLoading")}</p>
      ) : error && runs.length === 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-destructive">
            {t("agents.runsLoadFailed", { error })}
          </p>
          <Button size="xs" variant="outline" onClick={() => void loadPage(0)}>
            {t("agents.retryRuns")}
          </Button>
        </div>
      ) : visibleRuns.length === 0 ? (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">
            {runs.length > 0
              ? t(hasMore ? "agents.projectRunsFilterPageEmpty" : "agents.projectRunsFilterEmpty")
              : t(hasMore ? "agents.projectRunsPageEmpty" : "agents.projectRunsEmpty")}
          </p>
          {hasMore ? (
            <Button
              size="sm"
              variant="outline"
              disabled={loading}
              onClick={() => void loadPage(cursor)}
            >
              {loading ? t("agents.runsLoading") : t("agents.loadMoreRuns")}
            </Button>
          ) : null}
        </div>
      ) : (
        <>
          <ol className="space-y-2">
            {visibleRuns.map((run) => (
              <li key={run.id} className="rounded-lg border border-border p-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{run.workflowName}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {t(`agents.runStatus.${run.status}`)} ·{" "}
                      {run.status === "running" && run.currentStepIndex !== null
                        ? t("agents.runProgress", {
                            current: run.currentStepIndex + 1,
                            total: run.steps.length,
                          })
                        : t("agents.runStepCount", { count: run.steps.length })}
                    </p>
                  </div>
                  <time className="shrink-0 text-xs text-muted-foreground" dateTime={run.createdAt}>
                    {new Date(run.createdAt).toLocaleString()}
                  </time>
                </div>
                {run.status === "queued" || run.status === "running" ? (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={startingWorkflowId !== null}
                    onClick={() => void cancelWorkflowRun(run)}
                  >
                    {startingWorkflowId === run.workflowId
                      ? t("agents.cancellingRun")
                      : t("agents.cancelRun")}
                  </Button>
                ) : (
                  <div className="flex items-center gap-2">
                    {run.status === "failed" || run.status === "cancelled" ? (
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={startingWorkflowId !== null}
                        onClick={() => void resumeWorkflowRun(run)}
                      >
                        {startingWorkflowId === run.workflowId
                          ? t("agents.resumingRun")
                          : t("agents.resumeRun")}
                      </Button>
                    ) : null}
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={startingWorkflowId !== null}
                      onClick={() => void retryWorkflowRun(run)}
                    >
                      {startingWorkflowId === run.workflowId
                        ? t("agents.retryingRun")
                        : t("agents.runAgain")}
                    </Button>
                  </div>
                )}
                <ol className="mt-3 space-y-1 border-l border-border pl-3">
                  {run.steps.map((step) => (
                    <li key={step.id} className="text-xs">
                      <span className="font-medium">{step.name}</span>
                      <span className="ml-2 text-muted-foreground">
                        {t(`agents.runStepStatus.${step.status}`)}
                      </span>
                      {step.error ? <p className="mt-1 text-destructive">{step.error}</p> : null}
                      {step.threadId ? (
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() =>
                            void navigate({
                              to: "/$environmentId/$threadId",
                              params: buildThreadRouteParams(
                                scopeThreadRef(environmentId, ThreadId.make(step.threadId!)),
                              ),
                            })
                          }
                        >
                          {t("agents.openRunStepThread")}
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ol>
              </li>
            ))}
          </ol>
          {hasMore ? (
            <Button
              size="sm"
              variant="outline"
              disabled={loading}
              onClick={() => void loadPage(cursor)}
            >
              {loading ? t("agents.runsLoading") : t("agents.loadMoreRuns")}
            </Button>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {t("agents.runsLoadFailed", { error })}
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}

export function AgentWorkflowRunsPanel({
  projects,
  workflows,
}: {
  projects: ReadonlyArray<{
    readonly id: ProjectId;
    readonly environmentId: EnvironmentId;
    readonly title: string;
  }>;
  workflows: readonly AgentWorkflow[];
}) {
  const { t } = useTranslation();

  if (projects.length === 0) {
    return <p className="text-sm text-muted-foreground">{t("agents.runsNoProjects")}</p>;
  }

  return (
    <div className="space-y-5">
      {projects.map((project) => (
        <WorkflowRunsForProject
          key={`${project.environmentId}:${project.id}`}
          environmentId={project.environmentId}
          projectId={project.id}
          projectTitle={project.title}
          workflows={workflows}
        />
      ))}
    </div>
  );
}
