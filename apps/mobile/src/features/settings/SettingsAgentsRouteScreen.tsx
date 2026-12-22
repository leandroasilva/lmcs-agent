import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Pressable, TextInput, View } from "react-native";
import { useNavigation } from "@react-navigation/native";
import { useTranslation } from "react-i18next";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/unstable/reactivity";
import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import {
  type EnvironmentId,
  ProviderInstanceId,
  resolveAgentWorkflowStepLaunchability,
  type AgentWorkflowRunSummary,
  type ProjectId,
} from "@lmcstools/core";
import type {
  AgentProfile as AgentProfileType,
  AgentWorkspace,
  AgentWorkflow,
  AgentWorkflowStep,
} from "@lmcstools/core";
import { useAtomCommand } from "../../state/use-atom-command";
import { serverEnvironment } from "../../state/server";
import { projectEnvironment } from "../../state/projects";
import { useProjects, useThreadShells } from "../../state/entities";
import { useAtomQueryRunner } from "../../state/use-atom-query-runner";
import { AppText as Text } from "../../components/AppText";
import { ScreenScrollView } from "../../components/ScreenScrollView";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsEnvironmentFilterHeader } from "./components/SettingsEnvironmentFilterHeader";
import { useSettingsEnvironmentFilter } from "./settings-environment-filter";
import { uuidv4 } from "../../lib/uuid";
import { resolveMobileSettingsTargets } from "./settings-scoped-server";
import {
  MAX_AGENT_CONFIGURATION_IMPORT_BYTES,
  parseAgentConfigurationImport,
} from "./agentConfigurationTransfer";

type Draft = {
  name: string;
  description: string;
  instructions: string;
  providerInstanceId: string;
  model: string;
  workspaceId: string;
};
type WorkflowDraft = {
  name: string;
  description: string;
  workspaceId: string;
  steps: Array<Pick<AgentWorkflowStep, "id" | "name" | "agentProfileId" | "task">>;
};
const emptyDraft: Draft = {
  name: "",
  description: "",
  instructions: "",
  providerInstanceId: "",
  model: "",
  workspaceId: "agent-workspace-default",
};
const DEFAULT_AGENT_WORKSPACE_ID = "agent-workspace-default";
const workflowRunProjectKey = (environmentId: string, projectId: string) =>
  `${environmentId}:${projectId}`;

function WorkflowRunEventsBridge({
  environmentId,
  projectId,
  onRun,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly onRun: (projectKey: string, run: AgentWorkflowRunSummary) => void;
}) {
  const result = useAtomValue(
    projectEnvironment.agentWorkflowRunEvents({ environmentId, input: { projectId } }),
  );
  useEffect(() => {
    if (AsyncResult.isSuccess(result)) {
      onRun(workflowRunProjectKey(environmentId, projectId), result.value);
    }
  }, [onRun, result]);
  return null;
}

export function SettingsAgentsRouteScreen() {
  const { t } = useTranslation();
  const navigation = useNavigation();
  const { selectedTargets } = useSettingsEnvironmentFilter();
  const targets = resolveMobileSettingsTargets(selectedTargets, null);
  const target = targets.length === 1 ? targets[0] : null;
  const targetEnvironmentId = target?.environment.environmentId;
  const profiles = target?.settings.agentProfiles ?? [];
  const agentWorkspaces = target?.settings.agentWorkspaces ?? [];
  const projects = useProjects();
  const defaultProjects = useMemo(
    () => projects.filter((project) => project.environmentId === target?.environment.environmentId),
    [projects, target?.environment.environmentId],
  );
  const threadShells = useThreadShells();
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const activeProjectId = defaultProjects.some((project) => project.id === selectedProjectId)
    ? selectedProjectId
    : defaultProjects[0]?.id;
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "agent profile update",
    reportFailure: true,
  });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [section, setSection] = useState<"agents" | "workflows" | "runs">("agents");
  const [runFilter, setRunFilter] = useState<"all" | "active" | "finished">("all");
  const [editingWorkflowId, setEditingWorkflowId] = useState<string | null>(null);
  const [workflowDraft, setWorkflowDraft] = useState<WorkflowDraft>({
    name: "",
    description: "",
    workspaceId: DEFAULT_AGENT_WORKSPACE_ID,
    steps: [],
  });
  const [pending, setPending] = useState(false);
  const [transferPending, setTransferPending] = useState(false);
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState(DEFAULT_AGENT_WORKSPACE_ID);
  const [newWorkspaceName, setNewWorkspaceName] = useState("");
  const [workspaceNameDraft, setWorkspaceNameDraft] = useState("");
  const [runsByProject, setRunsByProject] = useState<Record<string, AgentWorkflowRunSummary[]>>({});
  const [hasMoreRunsByProject, setHasMoreRunsByProject] = useState<Record<string, boolean>>({});
  const [runsLoading, setRunsLoading] = useState(false);
  const [runsError, setRunsError] = useState(false);
  const [startingRunKey, setStartingRunKey] = useState<string | null>(null);
  const runCursors = useRef<Record<string, number>>({});
  const runsRequestInFlight = useRef(false);
  const queryWorkflowRuns = useAtomQueryRunner(projectEnvironment.agentWorkflowRuns, {
    reportFailure: false,
  });
  const startWorkflowRun = useAtomCommand(projectEnvironment.startAgentWorkflowRun, {
    reportFailure: false,
  });
  const retryWorkflowRunCommand = useAtomCommand(projectEnvironment.retryAgentWorkflowRun, {
    reportFailure: false,
  });
  const resumeWorkflowRunCommand = useAtomCommand(projectEnvironment.resumeAgentWorkflowRun, {
    reportFailure: false,
  });
  const cancelWorkflowRunCommand = useAtomCommand(projectEnvironment.cancelAgentWorkflowRun, {
    reportFailure: false,
  });
  const workspaceOptions: AgentWorkspace[] = [
    ...(!agentWorkspaces.some((workspace) => workspace.id === DEFAULT_AGENT_WORKSPACE_ID)
      ? [
          {
            id: DEFAULT_AGENT_WORKSPACE_ID,
            name: t("settings.agents.defaultWorkspace"),
            description: "",
          },
        ]
      : []),
    ...agentWorkspaces,
  ];
  const visibleWorkspaceOptions = workspaceOptions;
  const activeWorkspaceId = visibleWorkspaceOptions.some(
    (workspace) => workspace.id === selectedWorkspaceId,
  )
    ? selectedWorkspaceId
    : (visibleWorkspaceOptions[0]?.id ?? DEFAULT_AGENT_WORKSPACE_ID);
  const workspaceProfiles = profiles.filter(
    (profile) => (profile.workspaceId ?? DEFAULT_AGENT_WORKSPACE_ID) === activeWorkspaceId,
  );
  const activeProfiles = workspaceProfiles.filter((profile) => !profile.archivedAt);
  const availableWorkflowProfiles = profiles.filter((profile) => !profile.archivedAt);
  const providerOptions = (target?.environment.serverConfig.providers ?? []).filter(
    (provider) =>
      provider.enabled &&
      provider.installed &&
      provider.auth.status !== "unauthenticated" &&
      provider.availability !== "unavailable",
  );
  const selectedProvider = providerOptions.find(
    (provider) => provider.instanceId === draft.providerInstanceId,
  );
  const profileContextSummary = (profile: AgentProfileType) =>
    [
      profile.providerInstanceId
        ? t("settings.agents.providerSummary", {
            name:
              providerOptions.find((provider) => provider.instanceId === profile.providerInstanceId)
                ?.displayName ?? profile.providerInstanceId,
          })
        : null,
      profile.model ? t("settings.agents.modelSummary", { model: profile.model }) : null,
    ]
      .filter((value): value is string => value !== null)
      .join(" · ");
  const profileContextById = new Map(
    profiles.map((profile) => [profile.id, profileContextSummary(profile)]),
  );
  const workflows = target?.settings.agentWorkflows ?? [];
  const workspaceWorkflows = workflows.filter(
    (workflow) => (workflow.workspaceId ?? DEFAULT_AGENT_WORKSPACE_ID) === activeWorkspaceId,
  );
  const activeWorkflows = workspaceWorkflows.filter((workflow) => !workflow.archivedAt);

  const loadRuns = useCallback(async () => {
    if (!targetEnvironmentId || runsRequestInFlight.current) return;
    runsRequestInFlight.current = true;
    setRunsLoading(true);
    setRunsError(false);
    try {
      const results = await Promise.all(
        defaultProjects.map(async (project) => {
          const projectKey = workflowRunProjectKey(project.environmentId, project.id);
          const afterSequence = runCursors.current[projectKey] ?? 0;
          const result = await queryWorkflowRuns({
            environmentId: project.environmentId,
            input: { projectId: project.id, afterSequence, limit: 500 },
          });
          return { projectId: project.id, projectKey, afterSequence, result };
        }),
      );
      if (results.some(({ result }) => result._tag !== "Success")) {
        throw new Error("workflow-runs-query-failed");
      }
      const nextRuns: Record<string, AgentWorkflowRunSummary[]> = {};
      const incrementalRuns: Record<string, AgentWorkflowRunSummary[]> = {};
      const nextHasMore: Record<string, boolean> = {};
      for (const { projectId, projectKey, afterSequence, result } of results) {
        if (result._tag !== "Success") throw new Error("workflow-runs-query-failed");
        runCursors.current[projectKey] = result.value.nextSequence;
        nextHasMore[projectKey] = result.value.hasMore;
        if (afterSequence > 0) {
          incrementalRuns[projectKey] = [...result.value.runs];
        } else {
          nextRuns[projectKey] = [...result.value.runs];
        }
      }
      setRunsByProject((current) => {
        const merged = { ...current, ...nextRuns };
        for (const [projectId, newRuns] of Object.entries(incrementalRuns)) {
          const latestById = new Map((current[projectId] ?? []).map((run) => [run.id, run]));
          for (const run of newRuns) latestById.set(run.id, run);
          merged[projectId] = [...latestById.values()];
        }
        for (const projectId of Object.keys(merged)) {
          merged[projectId]!.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        }
        return merged;
      });
      setHasMoreRunsByProject((current) => ({ ...current, ...nextHasMore }));
    } catch {
      setRunsError(true);
    } finally {
      runsRequestInFlight.current = false;
      setRunsLoading(false);
    }
  }, [defaultProjects, queryWorkflowRuns, targetEnvironmentId]);

  const loadMoreRuns = async (project: (typeof defaultProjects)[number]) => {
    if (runsRequestInFlight.current) return;
    runsRequestInFlight.current = true;
    const projectKey = workflowRunProjectKey(project.environmentId, project.id);
    const afterSequence = runCursors.current[projectKey] ?? 0;
    setRunsLoading(true);
    setRunsError(false);
    try {
      const result = await queryWorkflowRuns({
        environmentId: project.environmentId,
        input: { projectId: project.id, afterSequence, limit: 500 },
      });
      if (result._tag !== "Success") throw new Error("workflow-runs-page-query-failed");
      runCursors.current[projectKey] = result.value.nextSequence;
      setHasMoreRunsByProject((current) => ({
        ...current,
        [projectKey]: result.value.hasMore,
      }));
      setRunsByProject((current) => {
        const latestById = new Map((current[projectKey] ?? []).map((run) => [run.id, run]));
        for (const run of result.value.runs) latestById.set(run.id, run);
        return {
          ...current,
          [projectKey]: [...latestById.values()].sort((a, b) =>
            b.createdAt.localeCompare(a.createdAt),
          ),
        };
      });
    } catch {
      setRunsError(true);
    } finally {
      runsRequestInFlight.current = false;
      setRunsLoading(false);
    }
  };

  const applyLiveRun = useCallback((projectKey: string, run: AgentWorkflowRunSummary) => {
    setRunsByProject((current) => {
      const latestById = new Map((current[projectKey] ?? []).map((item) => [item.id, item]));
      const existing = latestById.get(run.id);
      if (!existing || run.updatedAt >= existing.updatedAt) latestById.set(run.id, run);
      return {
        ...current,
        [projectKey]: [...latestById.values()].sort((a, b) =>
          b.createdAt.localeCompare(a.createdAt),
        ),
      };
    });
  }, []);

  useEffect(() => {
    if (section === "runs") void loadRuns();
  }, [loadRuns, section]);

  const hasActiveRuns = defaultProjects.some((project) =>
    (runsByProject[workflowRunProjectKey(project.environmentId, project.id)] ?? []).some(
      (run) => run.status === "queued" || run.status === "running",
    ),
  );
  useEffect(() => {
    if (section !== "runs" || !hasActiveRuns) return;
    const timer = setTimeout(() => void loadRuns(), 5_000);
    return () => clearTimeout(timer);
  }, [hasActiveRuns, loadRuns, runsByProject, section]);

  const startWorkflow = async (projectId: ProjectId, workflow: AgentWorkflow) => {
    if (!target) return;
    const key = `${projectId}:${workflow.id}`;
    setStartingRunKey(key);
    const result = await startWorkflowRun({
      environmentId: target.environment.environmentId,
      input: { projectId, workflowId: workflow.id, runId: uuidv4() },
    });
    if (result._tag === "Success") {
      await loadRuns();
    } else {
      Alert.alert(t("settings.agents.runs"), t("settings.agents.runStartFailed"));
    }
    setStartingRunKey(null);
  };

  const retryWorkflowRun = async (projectId: ProjectId, run: AgentWorkflowRunSummary) => {
    if (!target) return;
    const key = `${projectId}:${run.workflowId}`;
    setStartingRunKey(key);
    const result = await retryWorkflowRunCommand({
      environmentId: target.environment.environmentId,
      input: { projectId, sourceRunId: run.id, runId: uuidv4() },
    });
    if (result._tag === "Success") {
      await loadRuns();
    } else {
      Alert.alert(t("settings.agents.runs"), t("settings.agents.runStartFailed"));
    }
    setStartingRunKey(null);
  };

  const cancelWorkflowRun = async (projectId: ProjectId, run: AgentWorkflowRunSummary) => {
    if (!target) return;
    setStartingRunKey(`${projectId}:${run.workflowId}`);
    const result = await cancelWorkflowRunCommand({
      environmentId: target.environment.environmentId,
      input: { projectId, runId: run.id },
    });
    if (result._tag !== "Success") {
      Alert.alert(t("settings.agents.runs"), t("settings.agents.runCancelFailed"));
    }
    setStartingRunKey(null);
  };

  const resumeWorkflowRun = async (projectId: ProjectId, run: AgentWorkflowRunSummary) => {
    if (!target) return;
    setStartingRunKey(`${projectId}:${run.workflowId}`);
    const result = await resumeWorkflowRunCommand({
      environmentId: target.environment.environmentId,
      input: { projectId, sourceRunId: run.id, runId: uuidv4() },
    });
    if (result._tag !== "Success") {
      Alert.alert(t("settings.agents.runs"), t("settings.agents.runResumeFailed"));
    }
    setStartingRunKey(null);
  };

  const openProfileChat = (profile: AgentProfileType, initialPrompt?: string, forceNew = false) => {
    if (!target) return;
    const existingThread =
      !forceNew && !initialPrompt
        ? threadShells
            .filter(
              (thread) =>
                thread.environmentId === target.environment.environmentId &&
                thread.agentProfileId === profile.id &&
                !thread.archivedAt,
            )
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]
        : undefined;
    if (existingThread) {
      navigation.navigate("Thread", {
        environmentId: String(existingThread.environmentId),
        threadId: String(existingThread.id),
      });
      return;
    }
    const project = defaultProjects.find((item) => item.id === activeProjectId);
    if (!project) {
      Alert.alert(t("settings.agents.startChat"), t("settings.agents.noProject"));
      return;
    }
    navigation.navigate("NewTaskSheet", {
      screen: "NewTaskDraft",
      params: {
        environmentId: project.environmentId,
        projectId: project.id,
        agentProviderInstanceId: profile.providerInstanceId,
        agentModel: profile.model,
        agentProfileId: profile.id,
        agentInstructions: profile.instructions,
        ...(initialPrompt ? { initialPrompt } : {}),
      },
    });
  };

  const exportConfiguration = async () => {
    if (!target || transferPending) return;
    setTransferPending(true);
    try {
      const cacheDirectory = FileSystem.cacheDirectory;
      if (!cacheDirectory) throw new Error("Cache directory is unavailable");
      const uri = `${cacheDirectory}lmcs-agent-config.json`;
      await FileSystem.writeAsStringAsync(
        uri,
        JSON.stringify(
          {
            version: 1,
            workspaces: agentWorkspaces,
            profiles: profiles.map(({ projectId: _projectId, ...profile }) => profile),
            workflows,
          },
          null,
          2,
        ),
        { encoding: FileSystem.EncodingType.UTF8 },
      );
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, {
          mimeType: "application/json",
          dialogTitle: t("settings.agents.export"),
          UTI: "public.json",
        });
      } else {
        Alert.alert(t("settings.agents.transferTitle"), t("settings.agents.shareUnavailable"));
      }
    } catch {
      Alert.alert(t("settings.agents.transferTitle"), t("settings.agents.exportError"));
    } finally {
      setTransferPending(false);
    }
  };

  const importConfiguration = async () => {
    if (!target || transferPending || pending) return;
    setTransferPending(true);
    setPending(true);
    try {
      const DocumentPicker = await import("expo-document-picker");
      const result = await DocumentPicker.getDocumentAsync({
        type: ["application/json", "text/json", "public.json"],
        copyToCacheDirectory: true,
      });
      if (result.canceled) return;
      if ((result.assets[0]!.size ?? 0) > MAX_AGENT_CONFIGURATION_IMPORT_BYTES) {
        throw new Error("Agent configuration import exceeds the size limit");
      }
      const contents = await FileSystem.readAsStringAsync(result.assets[0]!.uri);
      if (new TextEncoder().encode(contents).byteLength > MAX_AGENT_CONFIGURATION_IMPORT_BYTES) {
        throw new Error("Agent configuration import exceeds the size limit");
      }
      const bundle = parseAgentConfigurationImport(
        JSON.parse(contents) as unknown,
        {
          profileIds: new Set(profiles.map((profile) => profile.id)),
          workflowIds: new Set(workflows.map((workflow) => workflow.id)),
          workspaceIds: new Set(agentWorkspaces.map((workspace) => workspace.id)),
        },
        uuidv4,
        new Set(defaultProjects.map((project) => project.id)),
      );
      const update = await updateSettings({
        environmentId: target.environment.environmentId,
        input: {
          patch: {
            agentWorkspaces: [...agentWorkspaces, ...(bundle.workspaces ?? [])],
            agentProfiles: [...profiles, ...bundle.profiles],
            agentWorkflows: [...workflows, ...bundle.workflows],
          },
        },
      });
      if (update._tag === "Success") {
        setSection("agents");
        Alert.alert(
          t("settings.agents.transferTitle"),
          t(
            bundle.clearedProjectReferences > 0
              ? "settings.agents.importSuccessWithClearedProjects"
              : "settings.agents.importSuccess",
            {
              profiles: bundle.profiles.length,
              workflows: bundle.workflows.length,
              clearedProjects: bundle.clearedProjectReferences,
            },
          ),
        );
      } else {
        Alert.alert(t("settings.agents.transferTitle"), t("settings.agents.importSaveFailed"));
      }
    } catch {
      Alert.alert(t("settings.agents.transferTitle"), t("settings.agents.importError"));
    } finally {
      setPending(false);
      setTransferPending(false);
    }
  };

  const saveWorkflows = async (next: AgentWorkflow[]) => {
    if (!target || pending) return false;
    setPending(true);
    try {
      const result = await updateSettings({
        environmentId: target.environment.environmentId,
        input: { patch: { agentWorkflows: next } },
      });
      if (result._tag === "Success") return true;
      Alert.alert(t("settings.agents.workflows"), t("settings.agents.workflowSaveFailed"));
      return false;
    } catch {
      Alert.alert(t("settings.agents.workflows"), t("settings.agents.workflowSaveFailed"));
      return false;
    } finally {
      setPending(false);
    }
  };

  const duplicateWorkflow = async (workflow: AgentWorkflow) => {
    const { archivedAt: _archivedAt, ...source } = workflow;
    const copy: AgentWorkflow = {
      ...source,
      id: uuidv4(),
      name: `${workflow.name} (${t("settings.agents.copy")})`.slice(0, 120),
      enabled: true,
      steps: workflow.steps.map((step) => ({ ...step, id: uuidv4() })),
    };
    const saved = await saveWorkflows([...workflows, copy]);
    if (saved) editWorkflow(copy);
  };

  const requestDeleteWorkflow = (workflow: AgentWorkflow) => {
    Alert.alert(
      t("settings.agents.deleteWorkflowConfirmTitle"),
      t("settings.agents.deleteWorkflowConfirmDetail", { name: workflow.name }),
      [
        { text: t("common.cancel"), style: "cancel" },
        {
          text: t("settings.agents.confirmDeleteWorkflow"),
          style: "destructive",
          onPress: () => void saveWorkflows(workflows.filter((item) => item.id !== workflow.id)),
        },
      ],
    );
  };

  const editWorkflow = (workflow: AgentWorkflow) => {
    setEditingWorkflowId(workflow.id);
    setWorkflowDraft({
      name: workflow.name,
      description: workflow.description,
      workspaceId: workflow.workspaceId ?? DEFAULT_AGENT_WORKSPACE_ID,
      steps: workflow.steps.map((step) => ({ ...step })),
    });
  };

  const saveWorkflow = async () => {
    if (
      !target ||
      !workflowDraft.name.trim() ||
      workflowDraft.steps.length === 0 ||
      workflowDraft.steps.some(
        (step) =>
          !step.task.trim() || !profiles.some((profile) => profile.id === step.agentProfileId),
      ) ||
      pending
    )
      return;
    const existing = workflows.find((workflow) => workflow.id === editingWorkflowId);
    const next: AgentWorkflow = {
      id: existing?.id ?? uuidv4(),
      name: workflowDraft.name.trim(),
      description: workflowDraft.description.trim(),
      trigger: "manual",
      enabled: existing?.enabled ?? true,
      workspaceId: workflowDraft.workspaceId,
      steps: workflowDraft.steps.map((step, index) => ({
        id: step.id || uuidv4(),
        name: step.name.trim() || `${t("settings.agents.step")} ${index + 1}`,
        agentProfileId: step.agentProfileId,
        task: step.task.trim(),
      })),
      ...(existing?.archivedAt ? { archivedAt: existing.archivedAt } : {}),
    };
    const saved = await saveWorkflows(
      existing
        ? workflows.map((workflow) => (workflow.id === existing.id ? next : workflow))
        : [...workflows, next],
    );
    if (saved) {
      setEditingWorkflowId(null);
      setWorkflowDraft({
        name: "",
        description: "",
        workspaceId: activeWorkspaceId,
        steps: [],
      });
    }
  };

  const edit = (profile: AgentProfileType) => {
    setEditingId(profile.id);
    setSelectedWorkspaceId(profile.workspaceId ?? DEFAULT_AGENT_WORKSPACE_ID);
    setDraft({
      name: profile.name,
      description: profile.description,
      instructions: profile.instructions,
      providerInstanceId: profile.providerInstanceId ?? "",
      model: profile.model ?? "",
      workspaceId: profile.workspaceId ?? DEFAULT_AGENT_WORKSPACE_ID,
    });
  };

  const saveProfiles = async (next: AgentProfileType[]) => {
    if (!target || pending) return false;
    setPending(true);
    try {
      const result = await updateSettings({
        environmentId: target.environment.environmentId,
        input: { patch: { agentProfiles: next } },
      });
      if (result._tag === "Success") return true;
      Alert.alert(t("settings.agents.profiles"), t("settings.agents.profileSaveFailed"));
      return false;
    } catch {
      Alert.alert(t("settings.agents.profiles"), t("settings.agents.profileSaveFailed"));
      return false;
    } finally {
      setPending(false);
    }
  };

  const save = async () => {
    if (!target || !draft.name.trim() || !draft.instructions.trim() || pending) return;
    const existing = editingId ? profiles.find((profile) => profile.id === editingId) : undefined;
    const {
      model: _model,
      providerInstanceId: _providerInstanceId,
      projectId: _projectId,
      ...withoutProviderSelection
    } = existing ?? {};
    const profile: AgentProfileType = {
      ...withoutProviderSelection,
      id: editingId ?? uuidv4(),
      name: draft.name.trim(),
      description: draft.description.trim(),
      instructions: draft.instructions.trim(),
      ...(draft.providerInstanceId
        ? { providerInstanceId: ProviderInstanceId.make(draft.providerInstanceId) }
        : {}),
      ...(draft.model.trim() ? { model: draft.model.trim() } : {}),
      workspaceId: draft.workspaceId,
    };
    const next = editingId
      ? profiles.map((entry) => (entry.id === editingId ? profile : entry))
      : [...profiles, profile];
    if (await saveProfiles(next)) {
      setSelectedWorkspaceId(draft.workspaceId);
      setDraft({ ...emptyDraft, workspaceId: draft.workspaceId });
      setEditingId(null);
    }
  };

  const createAgentWorkspace = async () => {
    if (!target || pending || !newWorkspaceName.trim()) return;
    const workspace: AgentWorkspace = {
      id: uuidv4(),
      name: newWorkspaceName.trim().slice(0, 120),
      description: "",
    };
    setPending(true);
    try {
      const result = await updateSettings({
        environmentId: target.environment.environmentId,
        input: { patch: { agentWorkspaces: [...agentWorkspaces, workspace] } },
      });
      if (result._tag === "Success") {
        setSelectedWorkspaceId(workspace.id);
        setWorkspaceNameDraft(workspace.name);
        setDraft({ ...emptyDraft, workspaceId: workspace.id });
        setEditingId(null);
        setNewWorkspaceName("");
      } else {
        Alert.alert(t("settings.agents.workspaces"), t("settings.agents.workspaceSaveFailed"));
      }
    } catch {
      Alert.alert(t("settings.agents.workspaces"), t("settings.agents.workspaceSaveFailed"));
    } finally {
      setPending(false);
    }
  };

  const saveWorkspaceSettings = async (patch: {
    agentWorkspaces: readonly AgentWorkspace[];
    agentProfiles: readonly AgentProfileType[];
    agentWorkflows: readonly AgentWorkflow[];
  }) => {
    if (!target || pending) return false;
    setPending(true);
    try {
      const result = await updateSettings({
        environmentId: target.environment.environmentId,
        input: { patch },
      });
      if (result._tag === "Success") return true;
      Alert.alert(t("settings.agents.workspaces"), t("settings.agents.workspaceSaveFailed"));
      return false;
    } catch {
      Alert.alert(t("settings.agents.workspaces"), t("settings.agents.workspaceSaveFailed"));
      return false;
    } finally {
      setPending(false);
    }
  };

  const renameAgentWorkspace = async () => {
    if (activeWorkspaceId === DEFAULT_AGENT_WORKSPACE_ID || !workspaceNameDraft.trim()) return;
    await saveWorkspaceSettings({
      agentWorkspaces: agentWorkspaces.map((workspace) =>
        workspace.id === activeWorkspaceId
          ? { ...workspace, name: workspaceNameDraft.trim().slice(0, 120) }
          : workspace,
      ),
      agentProfiles: profiles,
      agentWorkflows: workflows,
    });
  };

  const removeAgentWorkspace = () => {
    if (!target || activeWorkspaceId === DEFAULT_AGENT_WORKSPACE_ID) return;
    const removedId = activeWorkspaceId;
    Alert.alert(
      t("settings.agents.removeWorkspaceTitle"),
      t("settings.agents.removeWorkspaceDescription", {
        name: workspaceOptions.find((workspace) => workspace.id === removedId)?.name ?? "",
      }),
      [
        { text: t("common.cancel"), style: "cancel" },
        {
          text: t("settings.agents.removeWorkspace"),
          style: "destructive",
          onPress: () => {
            const defaultWorkspace = agentWorkspaces.find(
              (workspace) => workspace.id === DEFAULT_AGENT_WORKSPACE_ID,
            ) ?? {
              id: DEFAULT_AGENT_WORKSPACE_ID,
              name: t("settings.agents.defaultWorkspace"),
              description: "",
            };
            void saveWorkspaceSettings({
              agentWorkspaces: [
                ...agentWorkspaces.filter((workspace) => workspace.id !== removedId),
                ...(agentWorkspaces.some((workspace) => workspace.id === DEFAULT_AGENT_WORKSPACE_ID)
                  ? []
                  : [defaultWorkspace]),
              ],
              agentProfiles: profiles.map((profile) =>
                profile.workspaceId === removedId
                  ? { ...profile, workspaceId: DEFAULT_AGENT_WORKSPACE_ID }
                  : profile,
              ),
              agentWorkflows: workflows.map((workflow) =>
                workflow.workspaceId === removedId
                  ? { ...workflow, workspaceId: DEFAULT_AGENT_WORKSPACE_ID }
                  : workflow,
              ),
            }).then((saved) => {
              if (!saved) return;
              setSelectedWorkspaceId(DEFAULT_AGENT_WORKSPACE_ID);
              setWorkspaceNameDraft(t("settings.agents.defaultWorkspace"));
              setEditingId(null);
              setEditingWorkflowId(null);
              setDraft({ ...emptyDraft, workspaceId: DEFAULT_AGENT_WORKSPACE_ID });
              setWorkflowDraft({
                name: "",
                description: "",
                workspaceId: DEFAULT_AGENT_WORKSPACE_ID,
                steps: [],
              });
            });
          },
        },
      ],
    );
  };

  const updateProfile = async (profile: AgentProfileType) => {
    await saveProfiles(profiles.map((entry) => (entry.id === profile.id ? profile : entry)));
  };

  const confirmRemoveProfile = async (profileId: string) => {
    await saveProfiles(profiles.filter((profile) => profile.id !== profileId));
  };

  const removeProfile = (profileId: string) => {
    if (!target || pending) return;
    const referencingWorkflows = workflows.filter((workflow) =>
      workflow.steps.some((step) => step.agentProfileId === profileId),
    );
    if (referencingWorkflows.length > 0) {
      Alert.alert(
        t("settings.agents.profileInUseTitle"),
        t("settings.agents.profileInUseDetail", {
          workflows: referencingWorkflows.map((workflow) => workflow.name).join(" · "),
        }),
      );
      return;
    }
    const profile = profiles.find((candidate) => candidate.id === profileId);
    if (!profile) return;
    Alert.alert(
      t("settings.agents.deleteConfirmTitle"),
      t("settings.agents.deleteConfirmDetail", { name: profile.name }),
      [
        { text: t("common.cancel"), style: "cancel" },
        {
          text: t("settings.agents.confirmDelete"),
          style: "destructive",
          onPress: () => void confirmRemoveProfile(profileId),
        },
      ],
    );
  };

  const duplicateProfile = async (profile: AgentProfileType) => {
    if (!target || pending) return;
    const { archivedAt: _archivedAt, ...copySource } = profile;
    const copy: AgentProfileType = {
      ...copySource,
      id: uuidv4(),
      name: `${profile.name} (${t("settings.agents.copy")})`.slice(0, 120),
    };
    if (await saveProfiles([...profiles, copy])) edit(copy);
  };

  return (
    <>
      <SettingsEnvironmentFilterHeader />
      <SettingsScreen title={t("settings.index.agents")}>
        <ScreenScrollView
          contentInsetAdjustmentBehavior="automatic"
          showsVerticalScrollIndicator={false}
          className="flex-1"
          contentContainerClassName="gap-5 px-5 pt-4"
        >
          {!target ? (
            <Text className="text-base text-foreground-muted">
              {t("settings.agents.chooseOneEnvironment")}
            </Text>
          ) : (
            <>
              <Text className="text-sm text-foreground-muted">
                {t("settings.agents.description")}
              </Text>
              <View className="flex-row gap-2">
                {(["agents", "workflows", "runs"] as const).map((item) => (
                  <Pressable
                    key={item}
                    accessibilityRole="button"
                    accessibilityState={{ selected: section === item }}
                    onPress={() => setSection(item)}
                    className={`rounded-full px-4 py-2 ${section === item ? "bg-accent" : "bg-card"}`}
                  >
                    <Text className="text-sm text-foreground">
                      {t(
                        item === "agents"
                          ? "settings.agents.profiles"
                          : item === "workflows"
                            ? "settings.agents.workflows"
                            : "settings.agents.runs",
                      )}
                    </Text>
                  </Pressable>
                ))}
              </View>
              {defaultProjects.length > 0 ? (
                <View className="gap-2 rounded-xl border border-border bg-card p-4">
                  <Text className="text-sm text-foreground-muted">
                    {t("settings.agents.projectForChats")}
                  </Text>
                  <View className="flex-row flex-wrap gap-2">
                    {defaultProjects.map((project) => (
                      <Pressable
                        key={project.id}
                        accessibilityRole="button"
                        accessibilityState={{ selected: project.id === activeProjectId }}
                        onPress={() => setSelectedProjectId(project.id)}
                        className={`rounded-full px-3 py-2 ${project.id === activeProjectId ? "bg-accent" : "bg-background"}`}
                      >
                        <Text className="text-sm text-foreground">{project.title}</Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
              ) : null}
              <View className="gap-2 rounded-xl border border-border bg-card p-4">
                <Text className="text-sm text-foreground-muted">
                  {t("settings.agents.agentWorkspace")}
                </Text>
                <View className="flex-row flex-wrap gap-2">
                  {visibleWorkspaceOptions.map((workspace) => (
                    <Pressable
                      key={workspace.id}
                      accessibilityRole="button"
                      accessibilityState={{ selected: workspace.id === activeWorkspaceId }}
                      onPress={() => {
                        setSelectedWorkspaceId(workspace.id);
                        setWorkspaceNameDraft(workspace.name);
                        setEditingId(null);
                        setEditingWorkflowId(null);
                        setDraft({ ...emptyDraft, workspaceId: workspace.id });
                        setWorkflowDraft({
                          name: "",
                          description: "",
                          workspaceId: workspace.id,
                          steps: [],
                        });
                      }}
                      className={`rounded-full px-3 py-2 ${workspace.id === activeWorkspaceId ? "bg-accent" : "bg-background"}`}
                    >
                      <Text className="text-sm text-foreground">{workspace.name}</Text>
                    </Pressable>
                  ))}
                </View>
                <View className="flex-row items-center gap-2">
                  <TextInput
                    accessibilityLabel={t("settings.agents.newWorkspace")}
                    value={newWorkspaceName}
                    onChangeText={setNewWorkspaceName}
                    maxLength={120}
                    placeholder={t("settings.agents.newWorkspace")}
                    className="min-w-0 flex-1 rounded-lg border border-border px-3 py-2 text-foreground"
                  />
                  <Pressable
                    accessibilityRole="button"
                    disabled={pending || !newWorkspaceName.trim()}
                    onPress={() => void createAgentWorkspace()}
                    className="rounded-full bg-accent px-4 py-2"
                  >
                    <Text className="text-sm text-accent-foreground">
                      {t("settings.agents.createWorkspace")}
                    </Text>
                  </Pressable>
                </View>
                {activeWorkspaceId !== DEFAULT_AGENT_WORKSPACE_ID ? (
                  <View className="gap-2 border-t border-border pt-3">
                    <TextInput
                      accessibilityLabel={t("settings.agents.workspaceName")}
                      value={workspaceNameDraft}
                      onChangeText={setWorkspaceNameDraft}
                      maxLength={120}
                      className="rounded-lg border border-border px-3 py-2 text-foreground"
                    />
                    <View className="flex-row gap-2">
                      <Pressable
                        accessibilityRole="button"
                        disabled={pending || !workspaceNameDraft.trim()}
                        onPress={() => void renameAgentWorkspace()}
                        className="rounded-full bg-accent px-4 py-2"
                      >
                        <Text className="text-sm text-accent-foreground">
                          {t("settings.agents.renameWorkspace")}
                        </Text>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        disabled={pending}
                        onPress={removeAgentWorkspace}
                        className="rounded-full bg-card px-4 py-2"
                      >
                        <Text className="text-sm text-foreground">
                          {t("settings.agents.removeWorkspace")}
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                ) : null}
              </View>
              <View className="flex-row gap-3">
                <Pressable
                  accessibilityRole="button"
                  disabled={transferPending}
                  onPress={() => void exportConfiguration()}
                  className="rounded-full bg-card px-4 py-2"
                >
                  <Text className="text-sm text-foreground">{t("settings.agents.export")}</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  disabled={transferPending || pending}
                  onPress={() => void importConfiguration()}
                  className="rounded-full bg-card px-4 py-2"
                >
                  <Text className="text-sm text-foreground">{t("settings.agents.import")}</Text>
                </Pressable>
              </View>
              {transferPending ? (
                <Text
                  className="px-1 text-sm text-foreground-muted"
                  accessibilityLiveRegion="polite"
                >
                  {t("settings.agents.transferInProgress")}
                </Text>
              ) : null}
              {section === "runs" ? (
                <View className="gap-4">
                  <View className="flex-row items-center justify-between">
                    <Text className="text-base font-t3-medium text-foreground">
                      {t("settings.agents.runs")}
                    </Text>
                    <Pressable
                      accessibilityRole="button"
                      disabled={runsLoading}
                      onPress={() => void loadRuns()}
                    >
                      <Text className="text-sm text-accent-foreground">
                        {runsLoading
                          ? t("settings.agents.runsLoading")
                          : t("settings.agents.refreshRuns")}
                      </Text>
                    </Pressable>
                  </View>
                  <View
                    accessibilityRole="radiogroup"
                    accessibilityLabel={t("settings.agents.filterRuns")}
                    className="flex-row flex-wrap gap-2"
                  >
                    {(["all", "active", "finished"] as const).map((filter) => (
                      <Pressable
                        key={filter}
                        accessibilityRole="radio"
                        accessibilityState={{ selected: runFilter === filter }}
                        onPress={() => setRunFilter(filter)}
                        className={
                          runFilter === filter
                            ? "rounded-full bg-accent px-4 py-2"
                            : "rounded-full bg-card px-4 py-2"
                        }
                      >
                        <Text
                          className={
                            runFilter === filter
                              ? "text-sm text-accent-foreground"
                              : "text-sm text-foreground"
                          }
                        >
                          {t(`settings.agents.runFilter.${filter}`)}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                  {runsError && Object.keys(runsByProject).length > 0 ? (
                    <View className="flex-row flex-wrap items-center gap-3 rounded-xl border border-border bg-card px-4 py-3">
                      <Text className="flex-1 text-sm text-danger">
                        {t("settings.agents.runsLoadFailed")}
                      </Text>
                      <Pressable
                        accessibilityRole="button"
                        disabled={runsLoading}
                        onPress={() => void loadRuns()}
                        className="rounded-full bg-accent px-4 py-2"
                      >
                        <Text className="text-sm text-accent-foreground">
                          {t("settings.agents.retryRuns")}
                        </Text>
                      </Pressable>
                    </View>
                  ) : null}
                  {runsLoading && Object.keys(runsByProject).length === 0 ? (
                    <Text className="p-4 text-sm text-foreground-muted">
                      {t("settings.agents.runsLoading")}
                    </Text>
                  ) : runsError && Object.keys(runsByProject).length === 0 ? (
                    <View className="gap-3 rounded-xl border border-border bg-card p-4">
                      <Text className="text-sm text-danger">
                        {t("settings.agents.runsLoadFailed")}
                      </Text>
                      <Pressable
                        accessibilityRole="button"
                        disabled={runsLoading}
                        onPress={() => void loadRuns()}
                        className="self-start rounded-full bg-accent px-4 py-2"
                      >
                        <Text className="text-sm text-accent-foreground">
                          {t("settings.agents.retryRuns")}
                        </Text>
                      </Pressable>
                    </View>
                  ) : defaultProjects.length === 0 ? (
                    <Text className="p-4 text-sm text-foreground-muted">
                      {t("settings.agents.runsNoProjects")}
                    </Text>
                  ) : (
                    defaultProjects.map((project) => {
                      const projectRuns =
                        runsByProject[workflowRunProjectKey(project.environmentId, project.id)] ??
                        [];
                      const visibleProjectRuns = projectRuns.filter((run) =>
                        runFilter === "all"
                          ? true
                          : runFilter === "active"
                            ? run.status === "queued" || run.status === "running"
                            : run.status !== "queued" && run.status !== "running",
                      );
                      const projectKey = workflowRunProjectKey(project.environmentId, project.id);
                      const runnableWorkflows = activeWorkflows.filter(
                        (workflow) => workflow.enabled !== false,
                      );
                      return (
                        <SettingsSection key={project.id} title={project.title}>
                          {section === "runs" ? (
                            <WorkflowRunEventsBridge
                              environmentId={project.environmentId}
                              projectId={project.id}
                              onRun={applyLiveRun}
                            />
                          ) : null}
                          {runnableWorkflows.length > 0 ? (
                            <View className="flex-row flex-wrap gap-2 px-4 py-3">
                              {runnableWorkflows.map((workflow) => {
                                const key = `${project.id}:${workflow.id}`;
                                return (
                                  <Pressable
                                    key={workflow.id}
                                    accessibilityRole="button"
                                    disabled={startingRunKey !== null}
                                    onPress={() => void startWorkflow(project.id, workflow)}
                                    className="rounded-full bg-accent px-4 py-2"
                                  >
                                    <Text className="text-sm text-accent-foreground">
                                      {startingRunKey === key
                                        ? t("settings.agents.startingRun")
                                        : t("settings.agents.runWorkflow", {
                                            name: workflow.name,
                                          })}
                                    </Text>
                                  </Pressable>
                                );
                              })}
                            </View>
                          ) : null}
                          {projectRuns.length === 0 ? (
                            <Text className="p-4 text-sm text-foreground-muted">
                              {t("settings.agents.projectRunsEmpty")}
                            </Text>
                          ) : visibleProjectRuns.length === 0 ? (
                            <Text className="p-4 text-sm text-foreground-muted">
                              {t(
                                hasMoreRunsByProject[projectKey]
                                  ? "settings.agents.projectRunsFilterPageEmpty"
                                  : "settings.agents.projectRunsFilterEmpty",
                              )}
                            </Text>
                          ) : (
                            visibleProjectRuns.map((run) => (
                              <View key={run.id} className="gap-2 border-b border-border px-4 py-3">
                                <View className="flex-row items-start justify-between gap-3">
                                  <View className="min-w-0 flex-1">
                                    <Text className="font-t3-medium text-foreground">
                                      {run.workflowName}
                                    </Text>
                                    <Text className="mt-1 text-xs text-foreground-muted">
                                      {t(`settings.agents.runStatus.${run.status}`)} ·{" "}
                                      {run.status === "running" && run.currentStepIndex !== null
                                        ? t("settings.agents.runProgress", {
                                            current: run.currentStepIndex + 1,
                                            total: run.steps.length,
                                          })
                                        : t("settings.agents.runStepCount", {
                                            count: run.steps.length,
                                          })}
                                    </Text>
                                  </View>
                                  <Text className="text-xs text-foreground-muted">
                                    {new Date(run.createdAt).toLocaleString()}
                                  </Text>
                                </View>
                                {run.steps.map((step, index) => (
                                  <View
                                    key={step.id}
                                    className="flex-row items-center justify-between gap-2 rounded-lg bg-muted px-3 py-2"
                                  >
                                    <View className="min-w-0 flex-1">
                                      <Text className="text-sm text-foreground" numberOfLines={1}>
                                        {index + 1}. {step.name}
                                      </Text>
                                      <Text className="text-xs text-foreground-muted">
                                        {t(`settings.agents.runStepStatus.${step.status}`)}
                                      </Text>
                                      {step.error ? (
                                        <Text className="mt-1 text-xs text-danger">
                                          {step.error}
                                        </Text>
                                      ) : null}
                                    </View>
                                    {step.threadId ? (
                                      <Pressable
                                        accessibilityRole="button"
                                        accessibilityLabel={t("settings.agents.openRunStep", {
                                          step: step.name,
                                        })}
                                        onPress={() =>
                                          navigation.navigate("Thread", {
                                            environmentId: String(project.environmentId),
                                            threadId: String(step.threadId),
                                          })
                                        }
                                      >
                                        <Text className="text-xs text-accent-foreground">
                                          {t("settings.agents.openInChat")}
                                        </Text>
                                      </Pressable>
                                    ) : null}
                                  </View>
                                ))}
                                {run.status === "queued" || run.status === "running" ? (
                                  <Pressable
                                    accessibilityRole="button"
                                    disabled={startingRunKey !== null}
                                    onPress={() => void cancelWorkflowRun(project.id, run)}
                                    className="self-start rounded-full bg-card px-4 py-2"
                                  >
                                    <Text className="text-sm text-foreground">
                                      {startingRunKey === `${project.id}:${run.workflowId}`
                                        ? t("settings.agents.cancellingRun")
                                        : t("settings.agents.cancelRun")}
                                    </Text>
                                  </Pressable>
                                ) : (
                                  <View className="flex-row flex-wrap gap-2">
                                    {run.status === "failed" || run.status === "cancelled" ? (
                                      <Pressable
                                        accessibilityRole="button"
                                        disabled={startingRunKey !== null}
                                        onPress={() => void resumeWorkflowRun(project.id, run)}
                                        className="rounded-full bg-card px-4 py-2"
                                      >
                                        <Text className="text-sm text-foreground">
                                          {startingRunKey === `${project.id}:${run.workflowId}`
                                            ? t("settings.agents.resumingRun")
                                            : t("settings.agents.resumeRun")}
                                        </Text>
                                      </Pressable>
                                    ) : null}
                                    <Pressable
                                      accessibilityRole="button"
                                      disabled={startingRunKey !== null}
                                      onPress={() => void retryWorkflowRun(project.id, run)}
                                      className="rounded-full bg-card px-4 py-2"
                                    >
                                      <Text className="text-sm text-foreground">
                                        {startingRunKey === `${project.id}:${run.workflowId}`
                                          ? t("settings.agents.retryingRun")
                                          : t("settings.agents.runAgain")}
                                      </Text>
                                    </Pressable>
                                  </View>
                                )}
                              </View>
                            ))
                          )}
                          {hasMoreRunsByProject[projectKey] ? (
                            <Pressable
                              accessibilityRole="button"
                              disabled={runsLoading}
                              onPress={() => void loadMoreRuns(project)}
                              className="self-start rounded-full bg-card px-4 py-2"
                            >
                              <Text className="text-sm text-foreground">
                                {runsLoading
                                  ? t("settings.agents.runsLoading")
                                  : t("settings.agents.loadMoreRuns")}
                              </Text>
                            </Pressable>
                          ) : null}
                        </SettingsSection>
                      );
                    })
                  )}
                </View>
              ) : section === "workflows" ? (
                <>
                  <View className="rounded-xl border border-border bg-card p-4">
                    <Text className="text-sm text-foreground-muted">
                      {t("settings.agents.workflowSequentialExecution")}
                    </Text>
                  </View>
                  <SettingsSection title={t("settings.agents.workflows")}>
                    {activeWorkflows.length === 0 ? (
                      <Text className="p-4 text-sm text-foreground-muted">
                        {t(
                          workspaceWorkflows.some((workflow) => workflow.archivedAt)
                            ? "settings.agents.noActiveWorkflows"
                            : "settings.agents.noWorkflows",
                        )}
                      </Text>
                    ) : (
                      activeWorkflows.map((workflow) => (
                        <View key={workflow.id} className="gap-2 border-b border-border px-4 py-3">
                          <Pressable
                            accessibilityRole="button"
                            disabled={pending}
                            onPress={() => editWorkflow(workflow)}
                          >
                            <Text className="font-t3-medium text-base text-foreground">
                              {workflow.name}
                            </Text>
                            <Text className="mt-1 text-sm text-foreground-muted">
                              {t("settings.agents.workflowSummary", {
                                count: workflow.steps.length,
                              })}
                            </Text>
                            {workflow.enabled === false ? (
                              <Text className="mt-1 text-xs text-warning">
                                {t("settings.agents.workflowDisabled")}
                              </Text>
                            ) : null}
                            <View className="mt-2 gap-2">
                              {workflow.steps.map((step, index) => {
                                const profile = profiles.find(
                                  (item) => item.id === step.agentProfileId,
                                );
                                const launchability = resolveAgentWorkflowStepLaunchability({
                                  workflow,
                                  step,
                                  agentProfiles: profiles,
                                });
                                return (
                                  <Pressable
                                    key={step.id}
                                    accessibilityRole="button"
                                    accessibilityLabel={t("settings.agents.openWorkflowStep", {
                                      step: step.name,
                                      agent:
                                        profile?.name ?? t("settings.agents.unavailableProfile"),
                                    })}
                                    disabled={pending || launchability.status !== "ready"}
                                    onPress={() => {
                                      if (launchability.status === "ready") {
                                        openProfileChat(launchability.agent, step.task);
                                      }
                                    }}
                                    className="flex-row items-center justify-between rounded-lg bg-muted px-3 py-2"
                                  >
                                    <View className="min-w-0 flex-1">
                                      <Text className="text-sm text-foreground" numberOfLines={1}>
                                        {index + 1}. {step.name} ·{" "}
                                        {profile?.name ?? t("settings.agents.unavailableProfile")}
                                      </Text>
                                      {step.task.trim() ? (
                                        <Text
                                          className="mt-1 text-xs text-foreground-muted"
                                          numberOfLines={2}
                                        >
                                          {step.task}
                                        </Text>
                                      ) : null}
                                    </View>
                                    <Text className="ml-2 text-xs text-foreground-muted">
                                      {t("settings.agents.openInChat")}
                                    </Text>
                                  </Pressable>
                                );
                              })}
                            </View>
                            {workflow.steps.some(
                              (step) =>
                                profiles.find((profile) => profile.id === step.agentProfileId)
                                  ?.archivedAt,
                            ) ? (
                              <Text className="mt-1 text-xs text-warning">
                                {t("settings.agents.workflowUsesArchivedAgent")}
                              </Text>
                            ) : null}
                          </Pressable>
                          <View className="flex-row gap-4">
                            <Pressable
                              accessibilityRole="button"
                              accessibilityState={{ selected: workflow.enabled !== false }}
                              accessibilityLabel={t(
                                workflow.enabled === false
                                  ? "settings.agents.enableWorkflowNamed"
                                  : "settings.agents.disableWorkflowNamed",
                                { name: workflow.name },
                              )}
                              disabled={pending}
                              onPress={() =>
                                void saveWorkflows(
                                  workflows.map((item) =>
                                    item.id === workflow.id
                                      ? { ...item, enabled: item.enabled === false }
                                      : item,
                                  ),
                                )
                              }
                            >
                              <Text className="text-sm text-foreground-muted">
                                {t(
                                  workflow.enabled === false
                                    ? "settings.agents.enableWorkflow"
                                    : "settings.agents.disableWorkflow",
                                )}
                              </Text>
                            </Pressable>
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={t("settings.agents.duplicateNamed", {
                                name: workflow.name,
                              })}
                              disabled={pending}
                              onPress={() => void duplicateWorkflow(workflow)}
                            >
                              <Text className="text-sm text-foreground-muted">
                                {t("settings.agents.duplicate")}
                              </Text>
                            </Pressable>
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={t("settings.agents.archiveNamed", {
                                name: workflow.name,
                              })}
                              disabled={pending}
                              onPress={() =>
                                void saveWorkflows(
                                  workflows.map((item) =>
                                    item.id === workflow.id
                                      ? { ...item, archivedAt: new Date().toISOString() }
                                      : item,
                                  ),
                                )
                              }
                            >
                              <Text className="text-sm text-foreground-muted">
                                {t("settings.agents.archive")}
                              </Text>
                            </Pressable>
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={t("settings.agents.deleteNamed", {
                                name: workflow.name,
                              })}
                              disabled={pending}
                              onPress={() => requestDeleteWorkflow(workflow)}
                            >
                              <Text className="text-sm text-danger">
                                {t("settings.agents.delete")}
                              </Text>
                            </Pressable>
                          </View>
                        </View>
                      ))
                    )}
                  </SettingsSection>
                  {workspaceWorkflows.some((workflow) => workflow.archivedAt) ? (
                    <SettingsSection title={t("settings.agents.archived")}>
                      {workspaceWorkflows
                        .filter((workflow) => workflow.archivedAt)
                        .map((workflow) => {
                          const { archivedAt: _archivedAt, ...restored } = workflow;
                          return (
                            <View
                              key={workflow.id}
                              className="flex-row items-center justify-between gap-4 border-b border-border px-4 py-3"
                            >
                              <Pressable
                                accessibilityRole="button"
                                disabled={pending}
                                onPress={() => editWorkflow(workflow)}
                                className="flex-1 gap-1"
                              >
                                <Text className="text-base text-foreground">{workflow.name}</Text>
                                <Text className="text-sm text-foreground-muted">
                                  {t("settings.agents.workflowSummary", {
                                    count: workflow.steps.length,
                                  })}
                                </Text>
                                {workflow.description ? (
                                  <Text className="text-sm text-foreground-muted">
                                    {workflow.description}
                                  </Text>
                                ) : null}
                              </Pressable>
                              <View className="gap-3">
                                <Pressable
                                  accessibilityRole="button"
                                  accessibilityLabel={t("settings.agents.restoreNamed", {
                                    name: workflow.name,
                                  })}
                                  disabled={pending}
                                  onPress={() =>
                                    void saveWorkflows(
                                      workflows.map((item) =>
                                        item.id === workflow.id ? restored : item,
                                      ),
                                    )
                                  }
                                >
                                  <Text className="text-sm text-foreground-muted">
                                    {t("settings.agents.restore")}
                                  </Text>
                                </Pressable>
                                <Pressable
                                  accessibilityRole="button"
                                  accessibilityLabel={t("settings.agents.deleteNamed", {
                                    name: workflow.name,
                                  })}
                                  disabled={pending}
                                  onPress={() => requestDeleteWorkflow(workflow)}
                                >
                                  <Text className="text-sm text-danger">
                                    {t("settings.agents.delete")}
                                  </Text>
                                </Pressable>
                              </View>
                            </View>
                          );
                        })}
                    </SettingsSection>
                  ) : null}
                  <SettingsSection
                    title={t(
                      editingWorkflowId
                        ? "settings.agents.editWorkflow"
                        : "settings.agents.createWorkflow",
                    )}
                  >
                    {workflows.find((workflow) => workflow.id === editingWorkflowId)?.archivedAt ? (
                      <Text className="px-4 pb-2 text-sm text-foreground-muted">
                        {t("settings.agents.editingArchivedWorkflow")}
                      </Text>
                    ) : null}
                    {activeProfiles.length === 0 && !editingWorkflowId ? (
                      <Text className="p-4 text-sm text-foreground-muted">
                        {t("settings.agents.needProfile")}
                      </Text>
                    ) : (
                      <>
                        <Field
                          label={t("settings.agents.name")}
                          value={workflowDraft.name}
                          onChangeText={(name) => setWorkflowDraft({ ...workflowDraft, name })}
                        />
                        <Field
                          label={t("settings.agents.descriptionLabel")}
                          value={workflowDraft.description}
                          onChangeText={(description) =>
                            setWorkflowDraft({ ...workflowDraft, description })
                          }
                        />
                        <Text className="px-4 pt-2 text-sm text-foreground-muted">
                          {t("settings.agents.agentWorkspace")}
                        </Text>
                        <View className="flex-row flex-wrap gap-2 px-4 pb-2">
                          {visibleWorkspaceOptions.map((workspace) => (
                            <Pressable
                              key={workspace.id}
                              accessibilityRole="button"
                              accessibilityState={{
                                selected: workflowDraft.workspaceId === workspace.id,
                              }}
                              disabled={pending}
                              onPress={() =>
                                setWorkflowDraft({ ...workflowDraft, workspaceId: workspace.id })
                              }
                              className={`rounded-full px-3 py-2 ${workflowDraft.workspaceId === workspace.id ? "bg-accent" : "bg-card"}`}
                            >
                              <Text className="text-sm text-foreground">{workspace.name}</Text>
                            </Pressable>
                          ))}
                        </View>
                        {workflowDraft.steps.map((step, index) => (
                          <View key={step.id} className="gap-2 border-t border-border py-3">
                            <View className="flex-row items-center gap-3 px-4">
                              <Text className="font-t3-medium text-foreground">
                                {t("settings.agents.step")} {index + 1}
                              </Text>
                              <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={t("settings.agents.moveStepUp", {
                                  step: index + 1,
                                })}
                                disabled={index === 0}
                                onPress={() => {
                                  const steps = [...workflowDraft.steps];
                                  [steps[index - 1], steps[index]] = [
                                    steps[index]!,
                                    steps[index - 1]!,
                                  ];
                                  setWorkflowDraft({ ...workflowDraft, steps });
                                }}
                              >
                                <Text className="text-sm text-foreground-muted">↑</Text>
                              </Pressable>
                              <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={t("settings.agents.moveStepDown", {
                                  step: index + 1,
                                })}
                                disabled={index === workflowDraft.steps.length - 1}
                                onPress={() => {
                                  const steps = [...workflowDraft.steps];
                                  [steps[index], steps[index + 1]] = [
                                    steps[index + 1]!,
                                    steps[index]!,
                                  ];
                                  setWorkflowDraft({ ...workflowDraft, steps });
                                }}
                              >
                                <Text className="text-sm text-foreground-muted">↓</Text>
                              </Pressable>
                              {workflowDraft.steps.length > 1 ? (
                                <Pressable
                                  accessibilityRole="button"
                                  accessibilityLabel={t("settings.agents.removeStep", {
                                    step: index + 1,
                                  })}
                                  onPress={() =>
                                    setWorkflowDraft({
                                      ...workflowDraft,
                                      steps: workflowDraft.steps.filter(
                                        (item) => item.id !== step.id,
                                      ),
                                    })
                                  }
                                >
                                  <Text className="text-sm text-danger">
                                    {t("settings.agents.removeStep")}
                                  </Text>
                                </Pressable>
                              ) : null}
                            </View>
                            {!profiles.some((profile) => profile.id === step.agentProfileId) ? (
                              <Text className="px-4 text-xs text-danger">
                                {t("settings.agents.repairAgentReference")}
                              </Text>
                            ) : null}
                            <Field
                              label={t("settings.agents.stepName")}
                              value={step.name}
                              onChangeText={(name) =>
                                setWorkflowDraft({
                                  ...workflowDraft,
                                  steps: workflowDraft.steps.map((item) =>
                                    item.id === step.id ? { ...item, name } : item,
                                  ),
                                })
                              }
                            />
                            <Text className="px-4 pt-2 text-sm text-foreground-muted">
                              {t("settings.agents.workflowAgent")}
                            </Text>
                            <View className="flex-row flex-wrap gap-2 px-4">
                              {!profiles.some((profile) => profile.id === step.agentProfileId) ? (
                                <Text className="rounded-full border border-danger px-3 py-2 text-sm text-danger">
                                  {t("settings.agents.unavailableAgent")}
                                </Text>
                              ) : null}
                              {profiles
                                .filter(
                                  (profile) =>
                                    Boolean(profile.archivedAt) &&
                                    profile.id === step.agentProfileId,
                                )
                                .map((profile) => (
                                  <Pressable
                                    key={profile.id}
                                    accessibilityRole="button"
                                    accessibilityState={{ selected: true }}
                                    className="rounded-full border border-warning px-3 py-2"
                                  >
                                    <Text className="text-sm text-warning">
                                      {profile.name} · {t("settings.agents.archivedLabel")}
                                    </Text>
                                  </Pressable>
                                ))}
                              {availableWorkflowProfiles.map((profile) => (
                                <Pressable
                                  key={profile.id}
                                  accessibilityRole="button"
                                  accessibilityState={{
                                    selected: step.agentProfileId === profile.id,
                                  }}
                                  onPress={() =>
                                    setWorkflowDraft({
                                      ...workflowDraft,
                                      steps: workflowDraft.steps.map((item) =>
                                        item.id === step.id
                                          ? { ...item, agentProfileId: profile.id }
                                          : item,
                                      ),
                                    })
                                  }
                                  className={`rounded-full px-3 py-2 ${step.agentProfileId === profile.id ? "bg-accent" : "bg-card"}`}
                                >
                                  <Text className="text-sm text-foreground">{profile.name}</Text>
                                </Pressable>
                              ))}
                            </View>
                            <Field
                              label={t("settings.agents.workflowTask")}
                              value={step.task}
                              multiline
                              onChangeText={(task) =>
                                setWorkflowDraft({
                                  ...workflowDraft,
                                  steps: workflowDraft.steps.map((item) =>
                                    item.id === step.id ? { ...item, task } : item,
                                  ),
                                })
                              }
                            />
                          </View>
                        ))}
                        <Pressable
                          accessibilityRole="button"
                          disabled={
                            workflowDraft.steps.length >= 20 ||
                            availableWorkflowProfiles.length === 0
                          }
                          onPress={() => {
                            const firstActiveProfile = availableWorkflowProfiles[0];
                            if (!firstActiveProfile) return;
                            setWorkflowDraft({
                              ...workflowDraft,
                              steps: [
                                ...workflowDraft.steps,
                                {
                                  id: uuidv4(),
                                  name: `${t("settings.agents.step")} ${workflowDraft.steps.length + 1}`,
                                  agentProfileId: firstActiveProfile.id,
                                  task: "",
                                },
                              ],
                            });
                          }}
                          className="mx-4 self-start rounded-full bg-card px-4 py-2"
                        >
                          <Text className="text-sm text-foreground">
                            {t("settings.agents.addStep")}
                          </Text>
                        </Pressable>
                        {availableWorkflowProfiles.length === 0 ? (
                          <Text className="px-4 text-xs text-foreground-muted">
                            {t("settings.agents.needActiveProfileForStep")}
                          </Text>
                        ) : null}
                        <View className="flex-row gap-3 px-4 pb-4">
                          <Pressable
                            accessibilityRole="button"
                            disabled={
                              pending ||
                              !workflowDraft.name.trim() ||
                              workflowDraft.steps.length === 0 ||
                              workflowDraft.steps.some(
                                (step) =>
                                  !step.task.trim() ||
                                  !profiles.some((profile) => profile.id === step.agentProfileId),
                              )
                            }
                            onPress={() => void saveWorkflow()}
                            className="rounded-full bg-accent px-5 py-3"
                          >
                            <Text className="font-t3-medium text-accent-foreground">
                              {t(
                                editingWorkflowId
                                  ? "settings.agents.save"
                                  : "settings.agents.create",
                              )}
                            </Text>
                          </Pressable>
                          {editingWorkflowId ? (
                            <Pressable
                              accessibilityRole="button"
                              onPress={() => {
                                setEditingWorkflowId(null);
                                setWorkflowDraft({
                                  name: "",
                                  description: "",
                                  workspaceId: activeWorkspaceId,
                                  steps: [],
                                });
                              }}
                              className="rounded-full px-4 py-3"
                            >
                              <Text className="text-foreground-muted">{t("common.cancel")}</Text>
                            </Pressable>
                          ) : null}
                        </View>
                      </>
                    )}
                  </SettingsSection>
                </>
              ) : (
                <>
                  <SettingsSection title={t("settings.agents.profiles")}>
                    {activeProfiles.length === 0 ? (
                      <Text className="p-4 text-sm text-foreground-muted">
                        {t(
                          profiles.some((profile) => profile.archivedAt)
                            ? "settings.agents.noActiveProfiles"
                            : "settings.agents.empty",
                        )}
                      </Text>
                    ) : (
                      activeProfiles.map((profile) => (
                        <View key={profile.id} className="gap-2 border-b border-border px-4 py-3">
                          <Pressable
                            accessibilityRole="button"
                            disabled={pending}
                            onPress={() => edit(profile)}
                          >
                            <Text className="font-t3-medium text-base text-foreground">
                              {profile.name}
                            </Text>
                            {profile.description ? (
                              <Text className="mt-1 text-sm text-foreground-muted">
                                {profile.description}
                              </Text>
                            ) : null}
                            {profileContextById.get(profile.id) ? (
                              <Text className="mt-1 text-xs text-foreground-muted">
                                {profileContextById.get(profile.id)}
                              </Text>
                            ) : null}
                          </Pressable>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={t("settings.agents.startChatFor", {
                              name: profile.name,
                            })}
                            onPress={() => openProfileChat(profile)}
                            className="self-start rounded-full bg-accent px-4 py-2"
                          >
                            <Text className="text-sm text-accent-foreground">
                              {t("settings.agents.startChat")}
                            </Text>
                          </Pressable>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={t("settings.agents.newChatFor", {
                              name: profile.name,
                            })}
                            onPress={() => openProfileChat(profile, undefined, true)}
                            className="self-start rounded-full bg-card px-4 py-2"
                          >
                            <Text className="text-sm text-foreground">
                              {t("settings.agents.newChat")}
                            </Text>
                          </Pressable>
                          {threadShells.some(
                            (thread) =>
                              thread.environmentId === target?.environment.environmentId &&
                              thread.agentProfileId === profile.id &&
                              !thread.archivedAt,
                          ) ? (
                            <Text className="text-xs font-t3-medium text-foreground-muted">
                              {t("settings.agents.agentConversations")}
                            </Text>
                          ) : null}
                          {threadShells
                            .filter(
                              (thread) =>
                                thread.environmentId === target?.environment.environmentId &&
                                thread.agentProfileId === profile.id &&
                                !thread.archivedAt,
                            )
                            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
                            .slice(0, 5)
                            .map((thread) => (
                              <Pressable
                                key={`${thread.environmentId}:${thread.id}`}
                                accessibilityRole="button"
                                accessibilityLabel={t("settings.agents.openThreadNamed", {
                                  name: thread.title || t("settings.agents.untitledConversation"),
                                })}
                                onPress={() =>
                                  navigation.navigate("Thread", {
                                    environmentId: String(thread.environmentId),
                                    threadId: String(thread.id),
                                  })
                                }
                                className="rounded-lg bg-background px-3 py-2"
                              >
                                <Text className="text-sm text-foreground">
                                  {thread.title || t("settings.agents.untitledConversation")}
                                </Text>
                                <Text className="text-xs text-foreground-muted">
                                  {defaultProjects.find(
                                    (project) => project.id === thread.projectId,
                                  )?.title ?? t("settings.agents.unknownProject")}
                                </Text>
                              </Pressable>
                            ))}
                          <View className="flex-row gap-4">
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={t("settings.agents.duplicateNamed", {
                                name: profile.name,
                              })}
                              disabled={pending}
                              onPress={() => void duplicateProfile(profile)}
                            >
                              <Text className="text-sm text-foreground-muted">
                                {t("settings.agents.duplicate")}
                              </Text>
                            </Pressable>
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={t("settings.agents.archiveNamed", {
                                name: profile.name,
                              })}
                              disabled={pending}
                              onPress={() =>
                                void updateProfile({
                                  ...profile,
                                  archivedAt: new Date().toISOString(),
                                })
                              }
                            >
                              <Text className="text-sm text-foreground-muted">
                                {t("settings.agents.archive")}
                              </Text>
                            </Pressable>
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={t("settings.agents.deleteNamed", {
                                name: profile.name,
                              })}
                              disabled={pending}
                              onPress={() => void removeProfile(profile.id)}
                            >
                              <Text className="text-sm text-danger">
                                {t("settings.agents.delete")}
                              </Text>
                            </Pressable>
                          </View>
                        </View>
                      ))
                    )}
                  </SettingsSection>
                </>
              )}
              {workspaceProfiles.some((profile) => profile.archivedAt) ? (
                <SettingsSection title={t("settings.agents.archived")}>
                  {workspaceProfiles
                    .filter((profile) => profile.archivedAt)
                    .map((profile) => {
                      const { archivedAt: _archivedAt, ...restored } = profile;
                      return (
                        <View
                          key={profile.id}
                          className="flex-row items-center justify-between gap-4 border-b border-border px-4 py-3"
                        >
                          <Pressable
                            accessibilityRole="button"
                            disabled={pending}
                            onPress={() => edit(profile)}
                            className="flex-1"
                          >
                            <Text className="text-base text-foreground">{profile.name}</Text>
                            {profile.description ? (
                              <Text className="mt-1 text-sm text-foreground-muted">
                                {profile.description}
                              </Text>
                            ) : null}
                            {profileContextById.get(profile.id) ? (
                              <Text className="mt-1 text-xs text-foreground-muted">
                                {profileContextById.get(profile.id)}
                              </Text>
                            ) : null}
                          </Pressable>
                          <View className="gap-3">
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={t("settings.agents.restoreNamed", {
                                name: profile.name,
                              })}
                              disabled={pending}
                              onPress={() => void updateProfile(restored)}
                            >
                              <Text className="text-sm text-foreground-muted">
                                {t("settings.agents.restore")}
                              </Text>
                            </Pressable>
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={t("settings.agents.deleteNamed", {
                                name: profile.name,
                              })}
                              disabled={pending}
                              onPress={() => void removeProfile(profile.id)}
                            >
                              <Text className="text-sm text-danger">
                                {t("settings.agents.delete")}
                              </Text>
                            </Pressable>
                          </View>
                        </View>
                      );
                    })}
                </SettingsSection>
              ) : null}
              <SettingsSection
                title={t(editingId ? "settings.agents.edit" : "settings.agents.create")}
              >
                {profiles.find((profile) => profile.id === editingId)?.archivedAt ? (
                  <Text className="px-4 pb-2 text-sm text-foreground-muted">
                    {t("settings.agents.editingArchivedAgent")}
                  </Text>
                ) : null}
                <Field
                  label={t("settings.agents.name")}
                  value={draft.name}
                  onChangeText={(name) => setDraft({ ...draft, name })}
                />
                <Field
                  label={t("settings.agents.descriptionLabel")}
                  value={draft.description}
                  onChangeText={(description) => setDraft({ ...draft, description })}
                />
                <Text className="px-4 pt-2 text-sm text-foreground-muted">
                  {t("settings.agents.agentWorkspace")}
                </Text>
                <View className="flex-row flex-wrap gap-2 px-4">
                  {visibleWorkspaceOptions.map((workspace) => (
                    <Pressable
                      key={workspace.id}
                      accessibilityRole="button"
                      accessibilityState={{ selected: draft.workspaceId === workspace.id }}
                      onPress={() => setDraft({ ...draft, workspaceId: workspace.id })}
                      className={`rounded-full px-3 py-2 ${draft.workspaceId === workspace.id ? "bg-accent" : "bg-card"}`}
                    >
                      <Text className="text-sm text-foreground">{workspace.name}</Text>
                    </Pressable>
                  ))}
                </View>
                <Field
                  label={t("settings.agents.instructions")}
                  value={draft.instructions}
                  multiline
                  onChangeText={(instructions) => setDraft({ ...draft, instructions })}
                />
                <Text className="px-4 text-xs text-foreground-muted">
                  {t("settings.agents.instructionsAppliedToChat")}
                </Text>
                {providerOptions.length > 0 ? (
                  <>
                    <Text className="px-4 pt-2 text-sm text-foreground-muted">
                      {t("settings.agents.provider")}
                    </Text>
                    <View className="flex-row flex-wrap gap-2 px-4">
                      <Pressable
                        accessibilityRole="button"
                        accessibilityState={{ selected: !draft.providerInstanceId }}
                        onPress={() => setDraft({ ...draft, providerInstanceId: "", model: "" })}
                        className={`rounded-full px-3 py-2 ${!draft.providerInstanceId ? "bg-accent" : "bg-card"}`}
                      >
                        <Text className="text-sm text-foreground">
                          {t("settings.agents.defaultProvider")}
                        </Text>
                      </Pressable>
                      {providerOptions.map((provider) => (
                        <Pressable
                          key={provider.instanceId}
                          accessibilityRole="button"
                          accessibilityState={{
                            selected: draft.providerInstanceId === provider.instanceId,
                          }}
                          onPress={() =>
                            setDraft({
                              ...draft,
                              providerInstanceId: provider.instanceId,
                              model: provider.models.some((model) => model.slug === draft.model)
                                ? draft.model
                                : "",
                            })
                          }
                          className={`rounded-full px-3 py-2 ${draft.providerInstanceId === provider.instanceId ? "bg-accent" : "bg-card"}`}
                        >
                          <Text className="text-sm text-foreground">
                            {provider.displayName ?? provider.instanceId}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  </>
                ) : (
                  <Field
                    label={t("settings.agents.providerId")}
                    value={draft.providerInstanceId}
                    onChangeText={(providerInstanceId) =>
                      setDraft({ ...draft, providerInstanceId, model: "" })
                    }
                  />
                )}
                {selectedProvider && selectedProvider.models.length > 0 ? (
                  <>
                    <Text className="px-4 pt-2 text-sm text-foreground-muted">
                      {t("settings.agents.model")}
                    </Text>
                    <View className="flex-row flex-wrap gap-2 px-4">
                      {selectedProvider.models.map((model) => (
                        <Pressable
                          key={model.slug}
                          accessibilityRole="button"
                          accessibilityState={{ selected: draft.model === model.slug }}
                          onPress={() => setDraft({ ...draft, model: model.slug })}
                          className={`rounded-full px-3 py-2 ${draft.model === model.slug ? "bg-accent" : "bg-card"}`}
                        >
                          <Text className="text-sm text-foreground">{model.name}</Text>
                        </Pressable>
                      ))}
                    </View>
                  </>
                ) : (
                  <Field
                    label={t("settings.agents.model")}
                    value={draft.model}
                    onChangeText={(model) => setDraft({ ...draft, model })}
                  />
                )}
                <View className="flex-row gap-3 px-4 pb-4">
                  <Pressable
                    accessibilityRole="button"
                    disabled={pending || !draft.name.trim() || !draft.instructions.trim()}
                    onPress={() => void save()}
                    className="rounded-full bg-accent px-5 py-3"
                  >
                    <Text className="font-t3-medium text-accent-foreground">
                      {t(editingId ? "settings.agents.save" : "settings.agents.create")}
                    </Text>
                  </Pressable>
                  {editingId ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => {
                        setEditingId(null);
                        setDraft(emptyDraft);
                      }}
                      className="rounded-full px-4 py-3"
                    >
                      <Text className="text-foreground-muted">{t("common.cancel")}</Text>
                    </Pressable>
                  ) : null}
                </View>
              </SettingsSection>
            </>
          )}
        </ScreenScrollView>
      </SettingsScreen>
    </>
  );
}

function Field({
  label,
  value,
  multiline = false,
  onChangeText,
}: {
  label: string;
  value: string;
  multiline?: boolean;
  onChangeText: (value: string) => void;
}) {
  return (
    <View className="gap-2 px-4 py-2">
      <Text className="text-sm text-foreground-muted">{label}</Text>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChangeText}
        multiline={multiline}
        textAlignVertical={multiline ? "top" : "center"}
        className={`rounded-xl border border-border bg-background px-3 text-base text-foreground ${multiline ? "min-h-28 py-3" : "h-11"}`}
      />
    </View>
  );
}
