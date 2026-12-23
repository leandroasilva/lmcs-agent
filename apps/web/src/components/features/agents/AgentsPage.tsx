import { useMemo, useState } from "react";
import { useRef } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  BotIcon,
  CopyPlusIcon,
  MessageSquareIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import {
  usePrimarySettings,
  usePrimarySettingsAvailable,
  useUpdatePrimarySettings,
} from "~/hooks/useSettings";
import {
  type AgentWorkspace,
  AgentConfigurationExport,
  ProviderInstanceId,
  type AgentProfile as AgentProfileType,
} from "@lmcstools/core";
import {
  MAX_AGENT_CONFIGURATION_IMPORT_BYTES,
  parseAgentConfigurationImport,
} from "@lmcstools/core/agentConfigurationTransfer";
import { randomUUID } from "../../../lib/utils";
import {
  applyProviderInstanceSettings,
  deriveProviderInstanceEntries,
  sortProviderInstanceEntries,
} from "../../../providerInstances";
import { primaryServerProvidersAtom } from "../../../state/server";
import { useProjects, useThreadShells } from "../../../state/entities";
import { usePrimaryEnvironmentId } from "../../../state/environments";
import { useAtomValue } from "@effect/atom-react";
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
import { SidebarInset } from "../../ui/sidebar";
import { WorkspacePageContainer } from "../../layout/WorkspacePageContainer";
import { WorkspacePageHeader } from "../../layout/WorkspacePageHeader";
import { toastManager } from "../../ui/toast";
import { AgentWorkflowsPanel } from "./AgentWorkflowsPanel";
import { AgentWorkflowRunsPanel } from "./AgentWorkflowRunsPanel";
import { DEFAULT_AGENT_WORKSPACE_ID } from "./agentWorkspace";
import { scopeProjectRef, scopeThreadRef } from "@lmcstools/client/environment";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useComposerDraftStore } from "~/composerDraftStore";
import { createModelSelection } from "@lmcstools/core/model";
import { buildThreadRouteParams } from "../../../threadRoutes";

type AgentDraft = Pick<AgentProfileType, "name" | "description" | "instructions"> & {
  model: string;
  providerInstanceId: string;
  workspaceId: string;
};
const EMPTY_DRAFT: AgentDraft = {
  name: "",
  description: "",
  instructions: "",
  model: "",
  providerInstanceId: "",
  workspaceId: DEFAULT_AGENT_WORKSPACE_ID,
};

function restoreAgent(agent: AgentProfileType): AgentProfileType {
  const { archivedAt: _archivedAt, ...rest } = agent;
  return rest;
}

export function AgentsPage() {
  const { t } = useTranslation();
  const settings = usePrimarySettings();
  const allAgents = settings.agentProfiles;
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState(DEFAULT_AGENT_WORKSPACE_ID);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [newWorkspaceName, setNewWorkspaceName] = useState("");
  const [workspaceNameDraft, setWorkspaceNameDraft] = useState("");
  const [pendingDeleteWorkspaceId, setPendingDeleteWorkspaceId] = useState<string | null>(null);
  const available = usePrimarySettingsAvailable();
  const updateSettings = useUpdatePrimarySettings();
  const openNewThread = useNewThreadHandler();
  const navigate = useNavigate();
  const threadShells = useThreadShells();
  const serverProviders = useAtomValue(primaryServerProvidersAtom);
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const defaultProjects = useProjects().filter(
    (project) => project.environmentId === primaryEnvironmentId,
  );
  const activeProjectId = defaultProjects.some((project) => project.id === selectedProjectId)
    ? selectedProjectId
    : defaultProjects[0]?.id;
  const providerEntries = useMemo(
    () =>
      sortProviderInstanceEntries(
        applyProviderInstanceSettings(deriveProviderInstanceEntries(serverProviders), settings),
      ),
    [serverProviders, settings],
  );
  const [draft, setDraft] = useState<AgentDraft>(EMPTY_DRAFT);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [pendingDeleteAgent, setPendingDeleteAgent] = useState<AgentProfileType | null>(null);
  const [launchingAgentId, setLaunchingAgentId] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [section, setSection] = useState<"agents" | "workflows" | "runs">("agents");
  const importInputRef = useRef<HTMLInputElement>(null);
  const workspaceOptions: AgentWorkspace[] = [
    ...(!settings.agentWorkspaces.some((workspace) => workspace.id === DEFAULT_AGENT_WORKSPACE_ID)
      ? [{ id: DEFAULT_AGENT_WORKSPACE_ID, name: t("agents.defaultWorkspace"), description: "" }]
      : []),
    ...settings.agentWorkspaces,
  ];
  const visibleWorkspaceOptions = workspaceOptions;
  const activeWorkspaceId = visibleWorkspaceOptions.some(
    (workspace) => workspace.id === selectedWorkspaceId,
  )
    ? selectedWorkspaceId
    : (visibleWorkspaceOptions[0]?.id ?? DEFAULT_AGENT_WORKSPACE_ID);
  const agents = allAgents.filter(
    (agent) => (agent.workspaceId ?? DEFAULT_AGENT_WORKSPACE_ID) === activeWorkspaceId,
  );
  const workflows = settings.agentWorkflows.filter(
    (workflow) => (workflow.workspaceId ?? DEFAULT_AGENT_WORKSPACE_ID) === activeWorkspaceId,
  );
  const visibleAgents = agents.filter((agent) => Boolean(agent.archivedAt) === showArchived);
  const selectedAgent = agents.find((agent) => agent.id === selectedAgentId && !agent.archivedAt);
  const selectedAgentThreads = selectedAgent
    ? threadShells
        .filter(
          (thread) =>
            thread.environmentId === primaryEnvironmentId &&
            thread.agentProfileId === selectedAgent.id &&
            !thread.archivedAt,
        )
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, 8)
    : [];

  const openAgentChat = async (
    agent: AgentProfileType,
    initialPrompt?: string,
    forceNew = false,
  ) => {
    const existingThread =
      !forceNew && !initialPrompt
        ? threadShells
            .filter(
              (thread) =>
                thread.environmentId === primaryEnvironmentId &&
                thread.agentProfileId === agent.id &&
                !thread.archivedAt,
            )
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]
        : undefined;
    if (existingThread) {
      await navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(
          scopeThreadRef(existingThread.environmentId, existingThread.id),
        ),
      });
      return;
    }
    const project = defaultProjects.find((item) => item.id === activeProjectId);
    if (!project) {
      toastManager.add({
        type: "warning",
        title: t("agents.startChatProjectMissing"),
      });
      return;
    }
    setLaunchingAgentId(agent.id);
    try {
      const opened = await openNewThread(scopeProjectRef(project.environmentId, project.id));
      if (!opened) {
        toastManager.add({
          type: "error",
          title: t("agents.startChatFailed"),
          description: t("agents.startChatFailedDescription"),
        });
        return;
      }
      useComposerDraftStore.getState().setDraftThreadContext(opened.draftId, {
        agentProfileId: agent.id,
        agentInstructions: agent.instructions,
      });
      if (initialPrompt) {
        useComposerDraftStore.getState().setPrompt(opened.draftId, initialPrompt);
      }
      const preferredProvider = agent.providerInstanceId
        ? providerEntries.find((entry) => entry.instanceId === agent.providerInstanceId)
        : undefined;
      const preferredModel =
        agent.model ||
        preferredProvider?.models.find((model) => model.isDefault && !model.isCustom)?.slug ||
        preferredProvider?.models.find((model) => !model.isCustom)?.slug ||
        preferredProvider?.models[0]?.slug;
      const preferredModelAvailable = Boolean(
        preferredProvider?.enabled &&
        preferredProvider.isAvailable &&
        preferredModel &&
        preferredProvider.models.some((model) => model.slug === preferredModel),
      );
      if (agent.providerInstanceId && preferredModel && preferredModelAvailable) {
        useComposerDraftStore
          .getState()
          .setModelSelection(
            opened.draftId,
            createModelSelection(agent.providerInstanceId, preferredModel),
            { explicit: true, replaceOptions: true },
          );
      }
      if ((agent.providerInstanceId || agent.model) && !preferredModelAvailable) {
        toastManager.add({
          type: "warning",
          title: t("agents.preferredModelUnavailable"),
          description: t("agents.preferredModelUnavailableDescription", {
            preference: agent.model ?? agent.providerInstanceId,
          }),
        });
      }
    } catch {
      toastManager.add({
        type: "error",
        title: t("agents.startChatFailed"),
        description: t("agents.startChatConnectionDescription"),
      });
    } finally {
      setLaunchingAgentId((current) => (current === agent.id ? null : current));
    }
  };

  const save = () => {
    if (importing) return;
    const existing = editingId ? allAgents.find((agent) => agent.id === editingId) : undefined;
    const { model: _model, projectId: _projectId, ...existingWithoutModel } = existing ?? {};
    const profile: AgentProfileType = {
      ...existingWithoutModel,
      id: editingId ?? randomUUID(),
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
      ? allAgents.map((agent) => (agent.id === editingId ? profile : agent))
      : [...allAgents, profile];
    updateSettings({ agentProfiles: next });
    setSelectedWorkspaceId(draft.workspaceId);
    setSelectedAgentId(profile.id);
    setDraft({ ...EMPTY_DRAFT, workspaceId: draft.workspaceId });
    setEditingId(null);
  };

  const edit = (agent: AgentProfileType) => {
    setEditingId(agent.id);
    setSelectedAgentId(agent.id);
    setDraft({
      name: agent.name,
      description: agent.description,
      instructions: agent.instructions,
      model: agent.model ?? "",
      providerInstanceId: agent.providerInstanceId ?? "",
      workspaceId: agent.workspaceId ?? DEFAULT_AGENT_WORKSPACE_ID,
    });
    setSelectedWorkspaceId(agent.workspaceId ?? DEFAULT_AGENT_WORKSPACE_ID);
    setWorkspaceNameDraft(
      workspaceOptions.find(
        (workspace) => workspace.id === (agent.workspaceId ?? DEFAULT_AGENT_WORKSPACE_ID),
      )?.name ?? t("agents.defaultWorkspace"),
    );
  };

  const createAgentWorkspace = () => {
    const name = newWorkspaceName.trim();
    if (!name || importing) return;
    const workspace: AgentWorkspace = { id: randomUUID(), name, description: "" };
    updateSettings({ agentWorkspaces: [...settings.agentWorkspaces, workspace] });
    setSelectedWorkspaceId(workspace.id);
    setWorkspaceNameDraft(workspace.name);
    setSelectedAgentId(null);
    setNewWorkspaceName("");
    setDraft({ ...EMPTY_DRAFT, workspaceId: workspace.id });
    setEditingId(null);
    setSection("agents");
  };

  const renameAgentWorkspace = () => {
    const name = workspaceNameDraft.trim();
    if (!name || importing || activeWorkspaceId === DEFAULT_AGENT_WORKSPACE_ID) return;
    updateSettings({
      agentWorkspaces: settings.agentWorkspaces.map((workspace) =>
        workspace.id === activeWorkspaceId ? { ...workspace, name: name.slice(0, 120) } : workspace,
      ),
    });
  };

  const deleteAgentWorkspace = () => {
    const workspaceId = pendingDeleteWorkspaceId;
    if (!workspaceId || workspaceId === DEFAULT_AGENT_WORKSPACE_ID || importing) return;
    const defaultWorkspace =
      settings.agentWorkspaces.find((workspace) => workspace.id === DEFAULT_AGENT_WORKSPACE_ID) ??
      ({
        id: DEFAULT_AGENT_WORKSPACE_ID,
        name: t("agents.defaultWorkspace"),
        description: "",
      } satisfies AgentWorkspace);
    updateSettings({
      agentWorkspaces: [
        ...settings.agentWorkspaces.filter((workspace) => workspace.id !== workspaceId),
        ...(settings.agentWorkspaces.some(
          (workspace) => workspace.id === DEFAULT_AGENT_WORKSPACE_ID,
        )
          ? []
          : [defaultWorkspace]),
      ],
      agentProfiles: allAgents.map((agent) =>
        agent.workspaceId === workspaceId
          ? { ...agent, workspaceId: DEFAULT_AGENT_WORKSPACE_ID }
          : agent,
      ),
      agentWorkflows: settings.agentWorkflows.map((workflow) =>
        workflow.workspaceId === workspaceId
          ? { ...workflow, workspaceId: DEFAULT_AGENT_WORKSPACE_ID }
          : workflow,
      ),
    });
    setSelectedWorkspaceId(DEFAULT_AGENT_WORKSPACE_ID);
    setWorkspaceNameDraft(t("agents.defaultWorkspace"));
    setSelectedAgentId(null);
    setEditingId(null);
    setDraft({ ...EMPTY_DRAFT, workspaceId: DEFAULT_AGENT_WORKSPACE_ID });
    setPendingDeleteWorkspaceId(null);
  };

  const duplicate = (agent: AgentProfileType) => {
    if (importing) return;
    const { archivedAt: _archivedAt, ...copySource } = agent;
    const copy: AgentProfileType = {
      ...copySource,
      id: randomUUID(),
      name: `${agent.name} (${t("agents.copy")})`.slice(0, 120),
    };
    updateSettings({ agentProfiles: [...allAgents, copy] });
    setShowArchived(false);
    edit(copy);
  };

  const deleteAgent = (agent: AgentProfileType) => {
    if (importing) return;
    const referencingWorkflows = settings.agentWorkflows.filter((workflow) =>
      workflow.steps.some((step) => step.agentProfileId === agent.id),
    );
    if (referencingWorkflows.length > 0) {
      toastManager.add({
        type: "warning",
        title: t("agents.agentUsedByWorkflows"),
        description: referencingWorkflows.map((workflow) => workflow.name).join(" · "),
      });
      return;
    }
    setPendingDeleteAgent(agent);
  };

  const confirmDeleteAgent = () => {
    if (importing) return;
    const agent = pendingDeleteAgent;
    if (!agent) return;
    updateSettings({ agentProfiles: allAgents.filter((item) => item.id !== agent.id) });
    if (editingId === agent.id) {
      setDraft(EMPTY_DRAFT);
      setEditingId(null);
    }
    setPendingDeleteAgent(null);
  };

  const exportAgents = () => {
    const bundle: AgentConfigurationExport = {
      version: 1,
      workspaces: settings.agentWorkspaces,
      profiles: allAgents.map(({ projectId: _projectId, ...profile }) => profile),
      workflows: settings.agentWorkflows,
    };
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "lmcs-agent-config.json";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  };

  const importAgents = async (file: File | undefined) => {
    if (!file || importing) return;
    if (pendingDeleteAgent) {
      if (importInputRef.current) importInputRef.current.value = "";
      return;
    }
    setImporting(true);
    try {
      if (file.size > MAX_AGENT_CONFIGURATION_IMPORT_BYTES) {
        throw new Error("Agent configuration import exceeds the size limit");
      }
      const bundle = parseAgentConfigurationImport(
        JSON.parse(await file.text()) as unknown,
        {
          profileIds: new Set(allAgents.map((agent) => agent.id)),
          workflowIds: new Set(settings.agentWorkflows.map((workflow) => workflow.id)),
          workspaceIds: new Set(settings.agentWorkspaces.map((workspace) => workspace.id)),
        },
        randomUUID,
        new Set(defaultProjects.map((project) => project.id)),
      );
      updateSettings({
        agentWorkspaces: [...settings.agentWorkspaces, ...(bundle.workspaces ?? [])],
        agentProfiles: [...allAgents, ...bundle.profiles],
        agentWorkflows: [...settings.agentWorkflows, ...bundle.workflows],
      });
      toastManager.add({
        type: "success",
        title: t("agents.imported", {
          profiles: bundle.profiles.length,
          workflows: bundle.workflows.length,
        }),
        ...(bundle.clearedProjectReferences > 0
          ? {
              description: t("agents.clearedProjectReferences", {
                count: bundle.clearedProjectReferences,
              }),
            }
          : {}),
      });
    } catch {
      toastManager.add({
        type: "warning",
        title: t("agents.importFailed"),
        description: t("agents.importInvalidDescription"),
      });
    } finally {
      setImporting(false);
      if (importInputRef.current) importInputRef.current.value = "";
    }
  };

  return (
    <SidebarInset>
      <WorkspacePageHeader />
      <WorkspacePageContainer className="max-w-5xl">
        <div className="flex items-start gap-3 border-b border-border/60 pb-5">
          <div className="rounded-lg bg-muted p-2.5">
            <BotIcon className="size-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold">{t("agents.title")}</h1>
            <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
              {t("agents.description")}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-end gap-3 rounded-lg border border-border p-3">
          <label className="min-w-48 flex-1 space-y-1 text-sm">
            {t("agents.agentWorkspace")}
            <Select
              value={activeWorkspaceId}
              onValueChange={(value) => {
                if (!value) return;
                setSelectedWorkspaceId(value);
                setWorkspaceNameDraft(
                  workspaceOptions.find((workspace) => workspace.id === value)?.name ?? "",
                );
                setEditingId(null);
                setSelectedAgentId(null);
                setDraft({ ...EMPTY_DRAFT, workspaceId: value });
              }}
            >
              <SelectTrigger>
                <SelectValue placeholder={t("agents.selectAgentWorkspace")} />
              </SelectTrigger>
              <SelectPopup>
                {visibleWorkspaceOptions.map((workspace) => (
                  <SelectItem key={workspace.id} value={workspace.id}>
                    {workspace.name}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </label>
          <label className="min-w-48 flex-1 space-y-1 text-sm">
            {t("agents.newWorkspace")}
            <Input
              maxLength={120}
              value={newWorkspaceName}
              onChange={(event) => setNewWorkspaceName(event.target.value)}
            />
          </label>
          <Button
            size="sm"
            variant="outline"
            disabled={importing || newWorkspaceName.trim().length === 0}
            onClick={createAgentWorkspace}
          >
            <PlusIcon />
            {t("agents.createWorkspace")}
          </Button>
          {activeWorkspaceId !== DEFAULT_AGENT_WORKSPACE_ID ? (
            <>
              <label className="min-w-48 flex-1 space-y-1 text-sm">
                {t("agents.workspaceName")}
                <Input
                  maxLength={120}
                  value={workspaceNameDraft}
                  onChange={(event) => setWorkspaceNameDraft(event.target.value)}
                />
              </label>
              <Button
                size="sm"
                variant="outline"
                disabled={importing || !workspaceNameDraft.trim()}
                onClick={renameAgentWorkspace}
              >
                {t("agents.renameWorkspace")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={importing}
                onClick={() => setPendingDeleteWorkspaceId(activeWorkspaceId)}
              >
                <Trash2Icon />
                {t("agents.removeWorkspace")}
              </Button>
            </>
          ) : null}
        </div>
        {defaultProjects.length > 0 ? (
          <label className="block max-w-md space-y-1 text-sm">
            {t("agents.projectForChats")}
            <Select
              value={activeProjectId}
              onValueChange={(value) => value && setSelectedProjectId(value)}
            >
              <SelectTrigger>
                <SelectValue placeholder={t("agents.selectProjectForChats")} />
              </SelectTrigger>
              <SelectPopup>
                {defaultProjects.map((project) => (
                  <SelectItem key={project.id} value={project.id}>
                    {project.title}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </label>
        ) : null}
        <fieldset className="flex flex-wrap gap-2" aria-label={t("agents.sections")}>
          <Button
            size="sm"
            variant={section === "agents" ? "secondary" : "ghost"}
            aria-pressed={section === "agents"}
            onClick={() => setSection("agents")}
          >
            {t("agents.profiles")}
          </Button>
          <Button
            size="sm"
            variant={section === "workflows" ? "secondary" : "ghost"}
            aria-pressed={section === "workflows"}
            onClick={() => setSection("workflows")}
          >
            {t("agents.workflows")}
          </Button>
          <Button
            size="sm"
            variant={section === "runs" ? "secondary" : "ghost"}
            aria-pressed={section === "runs"}
            onClick={() => setSection("runs")}
          >
            {t("agents.runs")}
          </Button>
        </fieldset>

        {!available ? (
          <p className="rounded-lg border border-border p-4 text-sm text-muted-foreground">
            {t("agents.connectServer")}
          </p>
        ) : section === "workflows" ? (
          <AgentWorkflowsPanel
            workflows={workflows}
            agents={allAgents}
            workspaceOptions={visibleWorkspaceOptions}
            workspaceId={activeWorkspaceId}
            disabled={importing}
            onChange={(agentWorkflows) =>
              updateSettings({
                agentWorkflows: [
                  ...settings.agentWorkflows.filter(
                    (workflow) =>
                      (workflow.workspaceId ?? DEFAULT_AGENT_WORKSPACE_ID) !== activeWorkspaceId,
                  ),
                  ...agentWorkflows.map((workflow) => ({
                    ...workflow,
                    workspaceId: workflow.workspaceId ?? activeWorkspaceId,
                  })),
                ],
              })
            }
            onOpenStep={(agentProfileId, task) => {
              const agent = allAgents.find(
                (item) => item.id === agentProfileId && !item.archivedAt,
              );
              if (agent) void openAgentChat(agent, task);
            }}
          />
        ) : section === "runs" ? (
          <div className="space-y-4">
            <AgentWorkflowRunsPanel projects={defaultProjects} workflows={workflows} />
          </div>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={exportAgents}
                disabled={importing || allAgents.length === 0}
              >
                {t("agents.exportAgents")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={importing || pendingDeleteAgent !== null}
                onClick={() => importInputRef.current?.click()}
              >
                {t("agents.importAgents")}
              </Button>
              {importing ? (
                <p
                  className="self-center text-sm text-muted-foreground"
                  role="status"
                  aria-live="polite"
                >
                  {t("agents.importing")}
                </p>
              ) : null}
              <input
                ref={importInputRef}
                accept="application/json,.json"
                className="hidden"
                type="file"
                disabled={importing || pendingDeleteAgent !== null}
                onChange={(event) => void importAgents(event.currentTarget.files?.[0])}
              />
            </div>
            <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(280px,0.8fr)]">
              <section className="space-y-3" aria-label={t("agents.registeredAgents")}>
                <fieldset className="flex items-center gap-1" aria-label={t("agents.agentFilter")}>
                  <Button
                    size="sm"
                    variant={showArchived ? "ghost" : "secondary"}
                    disabled={importing}
                    onClick={() => setShowArchived(false)}
                  >
                    {t("agents.active")}
                  </Button>
                  <Button
                    size="sm"
                    variant={showArchived ? "secondary" : "ghost"}
                    disabled={importing}
                    onClick={() => setShowArchived(true)}
                  >
                    {t("agents.archived")}
                  </Button>
                </fieldset>
                {visibleAgents.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-border p-6 text-sm text-muted-foreground">
                    {showArchived
                      ? t("agents.archivedAgentsEmpty")
                      : agents.some((agent) => agent.archivedAt)
                        ? t("agents.noActiveAgents")
                        : t("agents.agentsEmpty")}
                  </div>
                ) : (
                  visibleAgents.map((agent) => (
                    <article
                      key={agent.id}
                      className={`rounded-lg border p-4 ${selectedAgentId === agent.id ? "border-primary bg-muted/30" : "border-border"}`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <button
                          className="min-w-0 text-left"
                          disabled={importing}
                          aria-pressed={selectedAgentId === agent.id}
                          onClick={() => {
                            setSelectedAgentId(agent.id);
                            setEditingId(null);
                          }}
                        >
                          <h2 className="font-medium">{agent.name}</h2>
                          {agent.description ? (
                            <p className="mt-1 text-sm text-muted-foreground">
                              {agent.description}
                            </p>
                          ) : null}
                          {agent.model ? (
                            <p className="mt-2 text-xs text-muted-foreground">
                              {t("agents.modelSummary", { model: agent.model })}
                            </p>
                          ) : null}
                          {agent.providerInstanceId ? (
                            <p className="mt-1 text-xs text-muted-foreground">
                              {t("agents.providerSummary", {
                                provider:
                                  providerEntries.find(
                                    (entry) => entry.instanceId === agent.providerInstanceId,
                                  )?.displayName ?? agent.providerInstanceId,
                              })}
                            </p>
                          ) : null}
                        </button>
                        {!showArchived ? (
                          <div className="flex shrink-0 items-center gap-1">
                            <Button
                              aria-label={t("agents.editAgentNamed", { name: agent.name })}
                              size="icon-sm"
                              variant="ghost"
                              disabled={importing}
                              onClick={() => edit(agent)}
                            >
                              <PencilIcon />
                            </Button>
                            <Button
                              aria-label={t("agents.openChatNamed", { name: agent.name })}
                              size="icon-sm"
                              variant="outline"
                              disabled={launchingAgentId !== null}
                              aria-busy={launchingAgentId === agent.id}
                              onClick={() => void openAgentChat(agent)}
                            >
                              <MessageSquareIcon />
                            </Button>
                          </div>
                        ) : null}
                        {showArchived ? (
                          <Button
                            aria-label={t("agents.restoreNamed", { name: agent.name })}
                            size="icon-sm"
                            variant="ghost"
                            disabled={importing}
                            onClick={() =>
                              updateSettings({
                                agentProfiles: allAgents.map((item) =>
                                  item.id === agent.id ? restoreAgent(item) : item,
                                ),
                              })
                            }
                          >
                            <ArchiveRestoreIcon />
                          </Button>
                        ) : (
                          <Button
                            aria-label={t("agents.archiveNamed", { name: agent.name })}
                            size="icon-sm"
                            variant="ghost"
                            disabled={importing}
                            onClick={() => {
                              updateSettings({
                                agentProfiles: allAgents.map((item) =>
                                  item.id === agent.id
                                    ? { ...item, archivedAt: new Date().toISOString() }
                                    : item,
                                ),
                              });
                              if (editingId === agent.id) {
                                setDraft({ ...EMPTY_DRAFT, workspaceId: activeWorkspaceId });
                                setEditingId(null);
                              }
                            }}
                          >
                            <ArchiveIcon />
                          </Button>
                        )}
                        {!showArchived ? (
                          <Button
                            aria-label={t("agents.duplicateNamed", { name: agent.name })}
                            size="icon-sm"
                            variant="ghost"
                            disabled={importing}
                            onClick={() => duplicate(agent)}
                          >
                            <CopyPlusIcon />
                          </Button>
                        ) : null}
                        <Button
                          aria-label={t("agents.deleteNamed", { name: agent.name })}
                          size="icon-sm"
                          variant="ghost"
                          disabled={importing}
                          onClick={() => deleteAgent(agent)}
                        >
                          <Trash2Icon />
                        </Button>
                      </div>
                    </article>
                  ))
                )}
              </section>

              {!editingId && selectedAgent ? (
                <section className="space-y-5 rounded-lg border border-border p-5">
                  <div className="flex items-start gap-4">
                    <div className="grid size-12 shrink-0 place-items-center rounded-2xl bg-muted text-lg font-semibold">
                      {selectedAgent.name.trim().slice(0, 1).toLocaleUpperCase()}
                    </div>
                    <div className="min-w-0 flex-1">
                      <h2 className="text-lg font-semibold">{selectedAgent.name}</h2>
                      {selectedAgent.description ? (
                        <p className="mt-1 text-sm text-muted-foreground">
                          {selectedAgent.description}
                        </p>
                      ) : null}
                      <p className="mt-2 text-xs text-muted-foreground">
                        {t("agents.workspaceMember", {
                          workspace:
                            workspaceOptions.find((item) => item.id === activeWorkspaceId)?.name ??
                            t("agents.defaultWorkspace"),
                        })}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {selectedAgent.providerInstanceId ? (
                      <span className="rounded-full border border-border px-2.5 py-1 text-xs text-muted-foreground">
                        {t("agents.providerSummary", {
                          provider:
                            providerEntries.find(
                              (entry) => entry.instanceId === selectedAgent.providerInstanceId,
                            )?.displayName ?? selectedAgent.providerInstanceId,
                        })}
                      </span>
                    ) : null}
                    {selectedAgent.model ? (
                      <span className="rounded-full border border-border px-2.5 py-1 text-xs text-muted-foreground">
                        {t("agents.modelSummary", { model: selectedAgent.model })}
                      </span>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap gap-2 border-b border-border pb-4">
                    <Button
                      size="sm"
                      disabled={launchingAgentId !== null}
                      aria-busy={launchingAgentId === selectedAgent.id}
                      onClick={() => void openAgentChat(selectedAgent)}
                    >
                      <MessageSquareIcon />
                      {t(
                        launchingAgentId === selectedAgent.id
                          ? "agents.openingChat"
                          : "agents.openChat",
                      )}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => edit(selectedAgent)}>
                      <PencilIcon />
                      {t("agents.editAgent")}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={launchingAgentId !== null}
                      onClick={() => void openAgentChat(selectedAgent, undefined, true)}
                    >
                      <PlusIcon />
                      {t("agents.newChat")}
                    </Button>
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-3">
                      <h3 className="text-sm font-medium">{t("agents.agentConversations")}</h3>
                      <span className="text-xs text-muted-foreground">
                        {t("agents.conversationCount", { count: selectedAgentThreads.length })}
                      </span>
                    </div>
                    {selectedAgentThreads.length === 0 ? (
                      <p className="rounded-md bg-muted/40 p-3 text-sm text-muted-foreground">
                        {t("agents.noAgentConversations")}
                      </p>
                    ) : (
                      <ul className="max-h-64 space-y-1 overflow-auto">
                        {selectedAgentThreads.map((thread) => (
                          <li key={`${thread.environmentId}:${thread.id}`}>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() =>
                                void navigate({
                                  to: "/$environmentId/$threadId",
                                  params: buildThreadRouteParams(
                                    scopeThreadRef(thread.environmentId, thread.id),
                                  ),
                                })
                              }
                            >
                              <span className="min-w-0 flex-1">
                                <span className="block truncate font-medium">
                                  {thread.title || t("agents.untitledConversation")}
                                </span>
                                <span className="block truncate text-xs text-muted-foreground">
                                  {defaultProjects.find(
                                    (project) => project.id === thread.projectId,
                                  )?.title ?? t("agents.unknownProject")}
                                </span>
                              </span>
                            </Button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div className="space-y-2">
                    <h3 className="text-sm font-medium">{t("agents.instructions")}</h3>
                    <p className="max-h-72 overflow-auto whitespace-pre-wrap rounded-md bg-muted/40 p-3 text-sm text-muted-foreground">
                      {selectedAgent.instructions}
                    </p>
                  </div>
                </section>
              ) : (
                <form
                  className="space-y-4 rounded-lg border border-border p-4"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (draft.name.trim() && draft.instructions.trim()) save();
                  }}
                >
                  <div className="flex items-center justify-between gap-3">
                    <h2 className="font-medium">
                      {t(editingId ? "agents.editAgent" : "agents.newAgent")}
                    </h2>
                    {editingId ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setDraft({ ...EMPTY_DRAFT, workspaceId: activeWorkspaceId });
                          setEditingId(null);
                        }}
                      >
                        {t("agents.cancel")}
                      </Button>
                    ) : null}
                  </div>
                  {agents.find((agent) => agent.id === editingId)?.archivedAt ? (
                    <p className="rounded-md border border-border bg-muted/40 p-3 text-sm text-muted-foreground">
                      {t("agents.editingArchivedAgent")}
                    </p>
                  ) : null}
                  <label htmlFor="agent-profile-name" className="block space-y-1.5 text-sm">
                    {t("agents.name")}
                    <Input
                      id="agent-profile-name"
                      required
                      maxLength={120}
                      value={draft.name}
                      onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                    />
                  </label>
                  <label htmlFor="agent-profile-description" className="block space-y-1.5 text-sm">
                    {t("agents.descriptionLabel")}
                    <Input
                      id="agent-profile-description"
                      maxLength={500}
                      value={draft.description}
                      onChange={(event) => setDraft({ ...draft, description: event.target.value })}
                    />
                  </label>
                  <label className="block space-y-1.5 text-sm">
                    {t("agents.agentWorkspace")}
                    <Select
                      value={draft.workspaceId}
                      onValueChange={(value) => {
                        if (!value) return;
                        setDraft({ ...draft, workspaceId: value });
                      }}
                    >
                      <SelectTrigger>
                        <SelectValue placeholder={t("agents.selectAgentWorkspace")} />
                      </SelectTrigger>
                      <SelectPopup>
                        {visibleWorkspaceOptions.map((workspace) => (
                          <SelectItem key={workspace.id} value={workspace.id}>
                            {workspace.name}
                          </SelectItem>
                        ))}
                      </SelectPopup>
                    </Select>
                  </label>
                  <label htmlFor="agent-profile-instructions" className="block space-y-1.5 text-sm">
                    {t("agents.instructions")}
                    <Textarea
                      id="agent-profile-instructions"
                      required
                      maxLength={32_000}
                      value={draft.instructions}
                      onChange={(event) => setDraft({ ...draft, instructions: event.target.value })}
                    />
                    <span className="text-xs text-muted-foreground">
                      {t("agents.instructionsAppliedToChat")}
                    </span>
                  </label>
                  <label className="block space-y-1.5 text-sm">
                    {t("agents.provider")}
                    {providerEntries.length > 0 ? (
                      <Select
                        value={draft.providerInstanceId}
                        onValueChange={(value) =>
                          setDraft({ ...draft, providerInstanceId: value ?? "", model: "" })
                        }
                      >
                        <SelectTrigger>
                          <SelectValue placeholder={t("agents.selectProvider")} />
                        </SelectTrigger>
                        <SelectPopup>
                          {providerEntries.map((entry) => (
                            <SelectItem key={entry.instanceId} value={entry.instanceId}>
                              {entry.displayName}
                            </SelectItem>
                          ))}
                        </SelectPopup>
                      </Select>
                    ) : (
                      <p className="rounded-md border border-border p-2 text-xs text-muted-foreground">
                        {t("agents.configureProvider")}
                      </p>
                    )}
                  </label>
                  <label className="block space-y-1.5 text-sm">
                    {t("agents.preferredModel")}
                    {providerEntries.find((entry) => entry.instanceId === draft.providerInstanceId)
                      ?.models.length ? (
                      <Select
                        value={draft.model}
                        onValueChange={(value) => setDraft({ ...draft, model: value ?? "" })}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder={t("agents.useDefaultModel")} />
                        </SelectTrigger>
                        <SelectPopup>
                          {providerEntries
                            .find((entry) => entry.instanceId === draft.providerInstanceId)!
                            .models.map((model) => (
                              <SelectItem key={model.slug} value={model.slug}>
                                {model.name}
                              </SelectItem>
                            ))}
                        </SelectPopup>
                      </Select>
                    ) : (
                      <Input
                        maxLength={200}
                        placeholder={t("agents.useProviderDefaultModel")}
                        value={draft.model}
                        onChange={(event) => setDraft({ ...draft, model: event.target.value })}
                      />
                    )}
                  </label>
                  <Button
                    className="w-full"
                    type="submit"
                    disabled={importing || !draft.name.trim() || !draft.instructions.trim()}
                  >
                    {editingId ? null : <PlusIcon />}
                    {t(editingId ? "agents.saveChanges" : "agents.createAgent")}
                  </Button>
                </form>
              )}
            </div>
          </>
        )}
      </WorkspacePageContainer>
      <AlertDialog
        open={pendingDeleteWorkspaceId !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDeleteWorkspaceId(null);
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("agents.removeWorkspaceTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("agents.removeWorkspaceDescription", {
                name:
                  workspaceOptions.find((workspace) => workspace.id === pendingDeleteWorkspaceId)
                    ?.name ?? "",
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              {t("agents.cancel")}
            </AlertDialogClose>
            <Button variant="destructive" disabled={importing} onClick={deleteAgentWorkspace}>
              {t("agents.removeWorkspace")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
      <AlertDialog
        open={pendingDeleteAgent !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDeleteAgent(null);
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("agents.deleteConfirmTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("agents.deleteConfirmDescription", { name: pendingDeleteAgent?.name ?? "" })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              {t("agents.cancel")}
            </AlertDialogClose>
            <Button variant="destructive" disabled={importing} onClick={confirmDeleteAgent}>
              {t("agents.confirmDelete")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </SidebarInset>
  );
}
