import { useEffect, useMemo, useState } from "react";
import { useRef } from "react";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  BotIcon,
  CopyPlusIcon,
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
  AgentProfile,
  type AgentProfile as AgentProfileType,
} from "@lmcstools/core";
import * as Schema from "effect/Schema";
import { randomUUID } from "../../../lib/utils";
import {
  applyProviderInstanceSettings,
  deriveProviderInstanceEntries,
  sortProviderInstanceEntries,
} from "../../../providerInstances";
import { primaryServerProvidersAtom } from "../../../state/server";
import { useAtomValue } from "@effect/atom-react";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { Textarea } from "../../ui/textarea";
import { SidebarInset } from "../../ui/sidebar";
import { WorkspacePageContainer } from "../../layout/WorkspacePageContainer";
import { WorkspacePageHeader } from "../../layout/WorkspacePageHeader";
import { toastManager } from "../../ui/toast";
import { AgentWorkflowsPanel } from "./AgentWorkflowsPanel";

type AgentDraft = Pick<AgentProfileType, "name" | "description" | "instructions"> & {
  model: string;
  providerInstanceId: string;
};
const EMPTY_DRAFT: AgentDraft = {
  name: "",
  description: "",
  instructions: "",
  model: "",
  providerInstanceId: "",
};

function restoreAgent(agent: AgentProfileType): AgentProfileType {
  const { archivedAt: _archivedAt, ...rest } = agent;
  return rest;
}

export function AgentsPage() {
  const settings = usePrimarySettings();
  const agents = settings.agentProfiles;
  const available = usePrimarySettingsAvailable();
  const updateSettings = useUpdatePrimarySettings();
  const serverProviders = useAtomValue(primaryServerProvidersAtom);
  const providerEntries = useMemo(
    () =>
      sortProviderInstanceEntries(
        applyProviderInstanceSettings(deriveProviderInstanceEntries(serverProviders), settings),
      ),
    [serverProviders, settings],
  );
  const [draft, setDraft] = useState<AgentDraft>(EMPTY_DRAFT);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [section, setSection] = useState<"agents" | "workflows" | "runs">("agents");
  const importInputRef = useRef<HTMLInputElement>(null);
  const visibleAgents = agents.filter((agent) => Boolean(agent.archivedAt) === showArchived);

  const save = () => {
    const existing = editingId ? agents.find((agent) => agent.id === editingId) : undefined;
    const { model: _model, ...existingWithoutModel } = existing ?? {};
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
    });
  };

  const duplicate = (agent: AgentProfileType) => {
    const { archivedAt: _archivedAt, ...copySource } = agent;
    const copy: AgentProfileType = {
      ...copySource,
      id: randomUUID(),
      name: `${agent.name} (cópia)`.slice(0, 120),
    };
    updateSettings({ agentProfiles: [...agents, copy] });
    setShowArchived(false);
    edit(copy);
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
    URL.revokeObjectURL(url);
  };

  const importAgents = async (file: File | undefined) => {
    if (!file) return;
    try {
      const parsed: unknown = JSON.parse(await file.text());
      const bundle = Array.isArray(parsed)
        ? {
            version: 1 as const,
            profiles: Schema.decodeSync(Schema.Array(AgentProfile))(parsed),
            workflows: [],
          }
        : Schema.decodeUnknownSync(AgentConfigurationExport)(parsed);
      const usedProfileIds = new Set(agents.map((agent) => agent.id));
      const profileIdMap = new Map<string, string>();
      const importedProfiles = bundle.profiles.map((agent) => {
        const id = usedProfileIds.has(agent.id) ? randomUUID() : agent.id;
        usedProfileIds.add(id);
        if (!profileIdMap.has(agent.id)) profileIdMap.set(agent.id, id);
        return { ...agent, id };
      });
      const usedWorkflowIds = new Set(settings.agentWorkflows.map((workflow) => workflow.id));
      const importedWorkflows = bundle.workflows.map((workflow) => {
        const id = usedWorkflowIds.has(workflow.id) ? randomUUID() : workflow.id;
        usedWorkflowIds.add(id);
        return {
          ...workflow,
          id,
          steps: workflow.steps.map((step) => ({
            ...step,
            agentProfileId: profileIdMap.get(step.agentProfileId) ?? step.agentProfileId,
          })),
        };
      });
      updateSettings({
        agentProfiles: [...agents, ...importedProfiles],
        agentWorkflows: [...settings.agentWorkflows, ...importedWorkflows],
      });
      toastManager.add({
        type: "success",
        title: `Importados ${importedProfiles.length} agentes e ${importedWorkflows.length} workflows`,
      });
    } catch {
      toastManager.add({
        type: "warning",
        title: "Não foi possível importar",
        description: "Use um backup JSON válido de agentes e workflows do LMCS.",
      });
    } finally {
      if (importInputRef.current) importInputRef.current.value = "";
    }
  };

  useEffect(() => {
    if (!editingId && !draft.providerInstanceId && providerEntries.length > 0) {
      setDraft((current) => ({ ...current, providerInstanceId: providerEntries[0]!.instanceId }));
    }
  }, [draft.providerInstanceId, editingId, providerEntries]);

  return (
    <SidebarInset>
      <WorkspacePageHeader />
      <WorkspacePageContainer className="max-w-5xl">
        <div className="flex items-start gap-3 border-b border-border/60 pb-5">
          <div className="rounded-lg bg-muted p-2.5">
            <BotIcon className="size-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold">Agentes</h1>
            <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
              Crie perfis reutilizáveis com instruções e modelo preferido. As conversas continuam
              usando os runtimes e threads do LMCS.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Seções de agentes">
          <Button
            size="sm"
            variant={section === "agents" ? "secondary" : "ghost"}
            aria-pressed={section === "agents"}
            onClick={() => setSection("agents")}
          >
            Agentes
          </Button>
          <Button
            size="sm"
            variant={section === "workflows" ? "secondary" : "ghost"}
            aria-pressed={section === "workflows"}
            onClick={() => setSection("workflows")}
          >
            Workflows
          </Button>
          <Button
            size="sm"
            variant={section === "runs" ? "secondary" : "ghost"}
            aria-pressed={section === "runs"}
            onClick={() => setSection("runs")}
          >
            Execuções
          </Button>
        </div>

        {!available ? (
          <p className="rounded-lg border border-border p-4 text-sm text-muted-foreground">
            Conecte um servidor LMCS para salvar perfis de agente.
          </p>
        ) : section === "workflows" ? (
          <AgentWorkflowsPanel
            workflows={settings.agentWorkflows}
            agents={agents}
            onChange={(agentWorkflows) => updateSettings({ agentWorkflows })}
          />
        ) : section === "runs" ? (
          <div className="rounded-lg border border-dashed border-border p-6 text-sm text-muted-foreground">
            O histórico aparecerá quando o executor durável de workflows estiver implementado.
            Nenhuma execução é iniciada nesta versão.
          </div>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={exportAgents}
                disabled={agents.length === 0}
              >
                Exportar agentes
              </Button>
              <Button size="sm" variant="outline" onClick={() => importInputRef.current?.click()}>
                Importar agentes
              </Button>
              <input
                ref={importInputRef}
                accept="application/json,.json"
                className="hidden"
                type="file"
                onChange={(event) => void importAgents(event.currentTarget.files?.[0])}
              />
            </div>
            <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(280px,0.8fr)]">
              <section className="space-y-3" aria-label="Agentes cadastrados">
                <div
                  className="flex items-center gap-1"
                  role="group"
                  aria-label="Filtro de agentes"
                >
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
                {visibleAgents.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-border p-6 text-sm text-muted-foreground">
                    {showArchived
                      ? "Nenhum agente arquivado."
                      : "Nenhum agente criado. Defina instruções para reutilizar uma configuração nas próximas conversas."}
                  </div>
                ) : (
                  visibleAgents.map((agent) => (
                    <article key={agent.id} className="rounded-lg border border-border p-4">
                      <div className="flex items-start justify-between gap-3">
                        <button
                          className="min-w-0 text-left"
                          disabled={showArchived}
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
                              Modelo: {agent.model}
                            </p>
                          ) : null}
                        </button>
                        {showArchived ? (
                          <Button
                            aria-label={`Restaurar ${agent.name}`}
                            size="icon-sm"
                            variant="ghost"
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
                            aria-label={`Arquivar ${agent.name}`}
                            size="icon-sm"
                            variant="ghost"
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
                            aria-label={`Duplicar ${agent.name}`}
                            size="icon-sm"
                            variant="ghost"
                            onClick={() => duplicate(agent)}
                          >
                            <CopyPlusIcon />
                          </Button>
                        ) : null}
                        <Button
                          aria-label={`Excluir ${agent.name}`}
                          size="icon-sm"
                          variant="ghost"
                          onClick={() => {
                            updateSettings({
                              agentProfiles: agents.filter((item) => item.id !== agent.id),
                            });
                            if (editingId === agent.id) {
                              setDraft(EMPTY_DRAFT);
                              setEditingId(null);
                            }
                          }}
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
                  <h2 className="font-medium">{editingId ? "Editar agente" : "Novo agente"}</h2>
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
                      Cancelar
                    </Button>
                  ) : null}
                </div>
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
                <label className="block space-y-1.5 text-sm">
                  Instruções
                  <Textarea
                    required
                    maxLength={32_000}
                    value={draft.instructions}
                    onChange={(event) => setDraft({ ...draft, instructions: event.target.value })}
                  />
                </label>
                <label className="block space-y-1.5 text-sm">
                  Provider
                  {providerEntries.length > 0 ? (
                    <Select
                      value={draft.providerInstanceId}
                      onValueChange={(value) =>
                        setDraft({ ...draft, providerInstanceId: value ?? "", model: "" })
                      }
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="Selecione um provider" />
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
                      Configure um provider em Settings para associá-lo ao perfil.
                    </p>
                  )}
                </label>
                <label className="block space-y-1.5 text-sm">
                  Modelo preferido (opcional)
                  {providerEntries.find((entry) => entry.instanceId === draft.providerInstanceId)
                    ?.models.length ? (
                    <Select
                      value={draft.model}
                      onValueChange={(value) => setDraft({ ...draft, model: value ?? "" })}
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="Usar modelo padrão" />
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
                      placeholder="Usar modelo padrão do provider"
                      value={draft.model}
                      onChange={(event) => setDraft({ ...draft, model: event.target.value })}
                    />
                  )}
                </label>
                <Button
                  className="w-full"
                  type="submit"
                  disabled={!draft.name.trim() || !draft.instructions.trim()}
                >
                  {editingId ? null : <PlusIcon />}
                  {editingId ? "Salvar alterações" : "Criar agente"}
                </Button>
              </form>
            </div>
          </>
        )}
      </WorkspacePageContainer>
    </SidebarInset>
  );
}
