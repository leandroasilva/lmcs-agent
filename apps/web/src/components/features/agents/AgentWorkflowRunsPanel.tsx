import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { AgentWorkflowRunSummary, EnvironmentId, ProjectId } from "@lmcstools/core";
import { projectEnvironment } from "~/state/projects";
import { formatEnvironmentQueryError } from "~/state/query";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";
import { Button } from "../../ui/button";

function WorkflowRunsForProject({
  environmentId,
  projectId,
  projectTitle,
}: {
  environmentId: EnvironmentId;
  projectId: ProjectId;
  projectTitle: string;
}) {
  const { t } = useTranslation();
  const queryRuns = useAtomQueryRunner(projectEnvironment.agentWorkflowRuns, {
    reportFailure: false,
  });
  const [runs, setRuns] = useState<AgentWorkflowRunSummary[]>([]);
  const [cursor, setCursor] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadPage = useCallback(
    async (afterSequence: number, replace: boolean) => {
      setLoading(true);
      setError(null);
      const result = await queryRuns({
        environmentId,
        input: { projectId, afterSequence, limit: 500 },
      });
      if (result._tag === "Success") {
        setRuns((current) => {
          if (replace) return [...result.value.runs];
          const latestById = new Map(current.map((run) => [run.id, run]));
          for (const run of result.value.runs) latestById.set(run.id, run);
          return [...latestById.values()];
        });
        setCursor(result.value.nextSequence);
        setHasMore(result.value.hasMore);
      } else {
        setError(
          result._tag === "Failure"
            ? formatEnvironmentQueryError(result.cause)
            : t("agents.runsLoadFailedGeneric"),
        );
      }
      setLoading(false);
    },
    [environmentId, projectId, queryRuns, t],
  );

  useEffect(() => {
    void loadPage(0, true);
  }, [loadPage]);

  return (
    <section className="space-y-2" aria-label={projectTitle}>
      <h2 className="text-sm font-medium">{projectTitle}</h2>
      {loading && runs.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("agents.runsLoading")}</p>
      ) : error && runs.length === 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-destructive">
            {t("agents.runsLoadFailed", { error })}
          </p>
          <Button size="xs" variant="outline" onClick={() => void loadPage(0, true)}>
            {t("agents.retryRuns")}
          </Button>
        </div>
      ) : runs.length === 0 ? (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">
            {t(hasMore ? "agents.projectRunsPageEmpty" : "agents.projectRunsEmpty")}
          </p>
          {hasMore ? (
            <Button
              size="sm"
              variant="outline"
              disabled={loading}
              onClick={() => void loadPage(cursor, false)}
            >
              {loading ? t("agents.runsLoading") : t("agents.loadMoreRuns")}
            </Button>
          ) : null}
        </div>
      ) : (
        <>
          <ol className="space-y-2">
            {runs.map((run) => (
              <li key={run.id} className="rounded-lg border border-border p-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{run.workflowName}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {t(`agents.runStatus.${run.status}`)} ·{" "}
                      {t("agents.runStepCount", { count: run.steps.length })}
                    </p>
                  </div>
                  <time className="shrink-0 text-xs text-muted-foreground" dateTime={run.createdAt}>
                    {new Date(run.createdAt).toLocaleString()}
                  </time>
                </div>
                <ol className="mt-3 space-y-1 border-l border-border pl-3">
                  {run.steps.map((step) => (
                    <li key={step.id} className="text-xs">
                      <span className="font-medium">{step.name}</span>
                      <span className="ml-2 text-muted-foreground">
                        {t(`agents.runStepStatus.${step.status}`)}
                      </span>
                      {step.error ? <p className="mt-1 text-destructive">{step.error}</p> : null}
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
              onClick={() => void loadPage(cursor, false)}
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
}: {
  projects: ReadonlyArray<{
    readonly id: ProjectId;
    readonly environmentId: EnvironmentId;
    readonly title: string;
  }>;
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
        />
      ))}
    </div>
  );
}
