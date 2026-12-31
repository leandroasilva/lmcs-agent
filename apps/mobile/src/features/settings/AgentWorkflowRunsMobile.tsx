import { useCallback, useEffect, useState } from "react";
import { Alert, Pressable, View } from "react-native";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/unstable/reactivity";
import type { AtomCommandResult } from "@lmcstools/client/state/runtime";
import { useTranslation } from "react-i18next";
import { type AgentWorkflowRunSummary, type EnvironmentId, type ProjectId } from "@lmcstools/core";
import { squashAtomCommandFailure } from "@lmcstools/client/state/runtime";

import { AppText as Text } from "../../components/AppText";
import { randomHex } from "../../lib/uuid";
import { projectEnvironment } from "../../state/projects";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAtomQueryRunner } from "../../state/use-atom-query-runner";
import { SettingsSection } from "./components/SettingsSection";
import { mergeAgentWorkflowRunSummaries } from "./agentWorkflowRunPresentation";

function WorkflowRunEvents(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly onRun: (run: AgentWorkflowRunSummary) => void;
}) {
  const eventResult = useAtomValue(
    projectEnvironment.agentWorkflowRunEvents({
      environmentId: props.environmentId,
      input: { projectId: props.projectId },
    }),
  );
  useEffect(() => {
    if (AsyncResult.isSuccess(eventResult)) props.onRun(eventResult.value);
  }, [eventResult, props.onRun]);
  return null;
}

export function AgentWorkflowRunsMobile(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
}) {
  const { t } = useTranslation();
  const queryRuns = useAtomQueryRunner(projectEnvironment.agentWorkflowRuns, {
    reportFailure: false,
  });
  const cancelRun = useAtomCommand(projectEnvironment.cancelAgentWorkflowRun, {
    reportFailure: false,
  });
  const retryRun = useAtomCommand(projectEnvironment.retryAgentWorkflowRun, {
    reportFailure: false,
  });
  const resumeRun = useAtomCommand(projectEnvironment.resumeAgentWorkflowRun, {
    reportFailure: false,
  });
  const [runs, setRuns] = useState<ReadonlyArray<AgentWorkflowRunSummary>>([]);
  const [loading, setLoading] = useState(true);
  const receiveRun = useCallback(
    (run: AgentWorkflowRunSummary) =>
      setRuns((current) => mergeAgentWorkflowRunSummaries(current, [run])),
    [],
  );
  const refreshRuns = useCallback(async () => {
    setLoading(true);
    const result = await queryRuns({
      environmentId: props.environmentId,
      input: { projectId: props.projectId, afterSequence: 0, limit: 100 },
    });
    setLoading(false);
    if (result._tag === "Success")
      setRuns((current) => mergeAgentWorkflowRunSummaries(current, result.value.runs));
    else {
      const error = squashAtomCommandFailure(result);
      Alert.alert(
        t("settings.serverControls.agentWorkflowRunsFailedTitle"),
        error instanceof Error
          ? error.message
          : t("settings.serverControls.agentWorkflowRunsFailedBody"),
      );
    }
  }, [props.environmentId, props.projectId, queryRuns, t]);
  useEffect(() => {
    void refreshRuns();
  }, [refreshRuns]);

  const runCommand = async (result: Promise<AtomCommandResult<unknown, unknown>>) => {
    const commandResult = await result;
    if (AsyncResult.isFailure(commandResult)) {
      const error = squashAtomCommandFailure(commandResult);
      Alert.alert(
        t("settings.serverControls.agentWorkflowRunsFailedTitle"),
        error instanceof Error
          ? error.message
          : t("settings.serverControls.agentWorkflowRunsFailedBody"),
      );
      return;
    }
    await refreshRuns();
  };

  return (
    <>
      <WorkflowRunEvents
        environmentId={props.environmentId}
        projectId={props.projectId}
        onRun={receiveRun}
      />
      <SettingsSection title={t("settings.serverControls.recentAgentWorkflowRuns")}>
        {runs.length === 0 && !loading ? (
          <Text className="px-4 py-3 text-sm text-foreground-muted">
            {t("settings.serverControls.noAgentWorkflowRuns")}
          </Text>
        ) : null}
        {loading && runs.length === 0 ? (
          <Text className="px-4 py-3 text-sm text-foreground-muted">
            {t("settings.serverControls.loadingAgentWorkflowRuns")}
          </Text>
        ) : null}
        {runs.map((run, index) => (
          <View
            key={run.id}
            className={index > 0 ? "gap-2 border-t border-border-subtle p-4" : "gap-2 p-4"}
          >
            <View className="flex-row items-center justify-between gap-3">
              <Text className="min-w-0 flex-1 text-base font-t3-medium text-foreground">
                {run.workflowName}
              </Text>
              <Text className="text-sm text-foreground-muted">
                {t(`settings.serverControls.workflowRunStatus.${run.status}`)}
              </Text>
            </View>
            <Text className="text-xs text-foreground-muted">
              {t("settings.serverControls.workflowRunStepCount", {
                succeeded: run.steps.filter((step) => step.status === "succeeded").length,
                total: run.steps.length,
              })}
            </Text>
            {run.steps.map((step) => (
              <View key={step.id} className="gap-0.5 rounded-xl bg-subtle px-3 py-2">
                <Text className="text-sm text-foreground">
                  {step.name} · {t(`settings.serverControls.workflowRunStatus.${step.status}`)}
                  {step.verification
                    ? ` · ${t(`settings.serverControls.verification.${step.verification}`)}`
                    : ""}
                </Text>
                {step.verification === "changes-requested" && step.output ? (
                  <Text className="text-xs leading-normal text-foreground-muted">
                    {step.output}
                  </Text>
                ) : null}
                {step.error ? (
                  <Text className="text-xs leading-normal text-danger">{step.error}</Text>
                ) : null}
              </View>
            ))}
            <View className="flex-row flex-wrap gap-2">
              {run.status === "queued" || run.status === "running" ? (
                <RunAction
                  label={t("settings.serverControls.cancelAgentWorkflowRun")}
                  disabled={loading}
                  onPress={() =>
                    void runCommand(
                      cancelRun({
                        environmentId: props.environmentId,
                        input: { projectId: props.projectId, runId: run.id },
                      }),
                    )
                  }
                />
              ) : null}
              {run.status === "failed" ? (
                <>
                  <RunAction
                    label={t("settings.serverControls.retryAgentWorkflowRun")}
                    disabled={loading}
                    onPress={() =>
                      void runCommand(
                        retryRun({
                          environmentId: props.environmentId,
                          input: {
                            projectId: props.projectId,
                            sourceRunId: run.id,
                            runId: `retry-${randomHex(8)}`,
                          },
                        }),
                      )
                    }
                  />
                  <RunAction
                    label={t("settings.serverControls.resumeAgentWorkflowRun")}
                    disabled={loading}
                    onPress={() =>
                      void runCommand(
                        resumeRun({
                          environmentId: props.environmentId,
                          input: {
                            projectId: props.projectId,
                            sourceRunId: run.id,
                            runId: `resume-${randomHex(8)}`,
                          },
                        }),
                      )
                    }
                  />
                </>
              ) : null}
            </View>
          </View>
        ))}
      </SettingsSection>
    </>
  );
}

function RunAction(props: {
  readonly label: string;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={props.disabled}
      className="rounded-full bg-subtle px-3 py-2 active:opacity-70"
      onPress={props.onPress}
    >
      <Text className="text-sm font-t3-medium text-foreground">{props.label}</Text>
    </Pressable>
  );
}
