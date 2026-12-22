import { useMemo, useState } from "react";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  BotIcon,
  CopyPlusIcon,
  MessageSquareIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import {
  usePrimarySettings,
  usePrimarySettingsAvailable,
  useUpdatePrimarySettings,
} from "~/hooks/useSettings";
import {
  AgentConfigurationExport,
  ProviderInstanceId,
  ProjectId,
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
import { useProjects } from "../../../state/entities";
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
import { scopeProjectRef } from "@lmcstools/client/environment";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useComposerDraftStore } from "~/composerDraftStore";
import { createModelSelection } from "@lmcstools/core/model";

type AgentDraft = Pick<AgentProfileType, "name" | "description" | "instructions"> & {
  model: string;
  providerInstanceId: string;
  projectId: string;
};
const EMPTY_DRAFT: AgentDraft = {
  name: "",
  description: "",
  instructions: "",
  model: "",
  providerInstanceId: "",
  projectId: "",
};

function restoreAgent(agent: AgentProfileType): AgentProfileType {
  const { archivedAt: _archivedAt, ...rest } = agent;
  return rest;
}

export function AgentsPage() {
  const { t } = useTranslation();
  const settings = usePrimarySettings();
  const agents = settings.agentProfiles;
  const available = usePrimarySettingsAvailable();
  const updateSettings = useUpdatePrimarySettings();
  const openNewThread = useNewThreadHandler();
  const serverProviders = useAtomValue(primaryServerProvidersAtom);
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const defaultProjects = useProjects().filter(
    (project) => project.environmentId === primaryEnvironmentId,
  );
  const providerEntries = useMemo(
    () =>
      sortProviderInstanceEntries(
        applyProviderInstanceSettings(deriveProviderInstanceEntries(serverProviders), settings),
      ),
    [serverProviders, settings],
  );
  const [draft, setDraft] = useState<AgentDraft>(EMPTY_DRAFT);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [pendingDeleteAgent, setPendingDeleteAgent] = useState<AgentProfileType | null>(null);
  const [launchingAgentId, setLaunchingAgentId] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [section, setSection] = useState<"agents" | "workflows" | "runs">("agents");
  const importInputRef = useRef<HTMLInputElement>(null);
  const visibleAgents = agents.filter((agent) => Boolean(agent.archivedAt) === showArchived);

  const openAgentChat = async (agent: AgentProfileType, initialPrompt?: string) => {
    const project = agent.projectId
      ? defaultProjects.find((candidate) => candidate.id === agent.projectId)
      : defaultProjects[0];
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
    const existing = editingId ? agents.find((agent) => agent.id === editingId) : undefined;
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
      ...(draft.projectId ? { projectId: ProjectId.make(draft.projectId) } : {}),
    };
    const next = editingId
      ? agents.map((agent) => (agent.id === editingId ? profile : agent))
      : [...agents, profile];
    updateSettings({ agentProfiles: next });
    setDraft(EMPTY_DRAFT);
    setEditingId(null);
  };

  const edit = (agent: AgentProfileType) => {
    setEditingId(agent.id);
    setDraft({
      name: agent.name,
      description: agent.description,
      instructions: agent.instructions,
      model: agent.model ?? "",
      providerInstanceId: agent.providerInstanceId ?? "",
      projectId: agent.projectId ?? "",
    });
  };

  const duplicate = (agent: AgentProfileType) => {
    if (importing) return;
    const { archivedAt: _archivedAt, ...copySource } = agent;
    const copy: AgentProfileType = {
      ...copySource,
      id: randomUUID(),
      name: `${agent.name} (${t("agents.copy")})`.slice(0, 120),
    };
    updateSettings({ agentProfiles: [...agents, copy] });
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
    updateSettings({ agentProfiles: agents.filter((item) => item.id !== agent.id) });
    if (editingId === agent.id) {
      setDraft(EMPTY_DRAFT);
      setEditingId(null);
    }
    setPendingDeleteAgent(null);
  };

  const exportAgents = () => {
    const bundle: AgentConfigurationExport = {
      version: 1,
      profiles: agents,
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
          profileIds: new Set(agents.map((agent) => agent.id)),
          workflowIds: new Set(settings.agentWorkflows.map((workflow) => workflow.id)),
        },
        randomUUID,
        new Set(defaultProjects.map((project) => project.id)),
      );
      updateSettings({
        agentProfiles: [...agents, ...bundle.profiles],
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
            workflows={settings.agentWorkflows}
            agents={agents}
            disabled={importing}
            onChange={(agentWorkflows) => updateSettings({ agentWorkflows })}
            onOpenStep={(agentProfileId, task) => {
              const agent = agents.find((item) => item.id === agentProfileId && !item.archivedAt);
              if (agent) void openAgentChat(agent, task);
            }}
          />
        ) : section === "runs" ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed border-border p-4">
              <p className="text-sm text-muted-foreground">{t("agents.runsQueuedNotice")}</p>
              <Button size="sm" variant="outline" onClick={() => setSection("workflows")}>
                {t("agents.openWorkflows")}
              </Button>
            </div>
            <AgentWorkflowRunsPanel projects={defaultProjects} />
          </div>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={exportAgents}
                disabled={importing || agents.length === 0}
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
                    <article key={agent.id} className="rounded-lg border border-border p-4">
                      <div className="flex items-start justify-between gap-3">
                        <button
                          className="min-w-0 text-left"
                          disabled={importing}
                          onClick={() => edit(agent)}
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
                          {agent.providerInstanceId || agent.projectId ? (
                            <p className="mt-1 text-xs text-muted-foreground">
                              {agent.providerInstanceId
                                ? t("agents.providerSummary", {
                                    provider:
                                      providerEntries.find(
                                        (entry) => entry.instanceId === agent.providerInstanceId,
                                      )?.displayName ?? agent.providerInstanceId,
                                  })
                                : null}
                              {agent.providerInstanceId && agent.projectId ? " · " : null}
                              {agent.projectId
                                ? t("agents.projectSummary", {
                                    project:
                                      defaultProjects.find(
                                        (project) => project.id === agent.projectId,
                                      )?.title ?? t("agents.projectUnavailableLabel"),
                                  })
                                : null}
                            </p>
                          ) : null}
                        </button>
                        {!showArchived ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={launchingAgentId !== null}
                            aria-busy={launchingAgentId === agent.id}
                            onClick={() => void openAgentChat(agent)}
                          >
                            <MessageSquareIcon />
                            {t(
                              launchingAgentId === agent.id
                                ? "agents.openingChat"
                                : "agents.openChat",
                            )}
                          </Button>
                        ) : null}
                        {showArchived ? (
                          <Button
                            aria-label={t("agents.restoreNamed", { name: agent.name })}
                            size="icon-sm"
                            variant="ghost"
                            disabled={importing}
                            onClick={() =>
                              updateSettings({
                                agentProfiles: agents.map((item) =>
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
                                agentProfiles: agents.map((item) =>
                                  item.id === agent.id
                                    ? { ...item, archivedAt: new Date().toISOString() }
                                    : item,
                                ),
                              });
                              if (editingId === agent.id) {
                                setDraft(EMPTY_DRAFT);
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
                        setDraft(EMPTY_DRAFT);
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
                  {t("agents.defaultProject")}
                  {defaultProjects.length > 0 ? (
                    <Select
                      value={draft.projectId || "__server_default__"}
                      onValueChange={(value) =>
                        setDraft({
                          ...draft,
                          projectId: value === "__server_default__" ? "" : (value ?? ""),
                        })
                      }
                    >
                      <SelectTrigger>
                        <SelectValue placeholder={t("agents.selectProject")} />
                      </SelectTrigger>
                      <SelectPopup>
                        <SelectItem value="__server_default__">
                          {t("agents.noDefaultProject")}
                        </SelectItem>
                        {defaultProjects.map((project) => (
                          <SelectItem key={project.id} value={project.id}>
                            {project.title}
                          </SelectItem>
                        ))}
                      </SelectPopup>
                    </Select>
                  ) : (
                    <p className="rounded-md border border-border p-2 text-xs text-muted-foreground">
                      {t("agents.noProjectAvailable")}
                    </p>
                  )}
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
            </div>
          </>
        )}
      </WorkspacePageContainer>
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
