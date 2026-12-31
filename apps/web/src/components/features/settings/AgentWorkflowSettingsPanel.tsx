import type { AgentWorkflow } from "@lmcstools/core";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingsSection } from "./settingsLayout";
import { Input } from "~/components/ui/input";

const stages = [
  {
    role: "plan",
    name: "Planejar",
    task: "Analyze the user request and produce an implementation plan.",
  },
  { role: "execute", name: "Executar", task: "Implement the requested changes." },
  {
    role: "verify",
    name: "Verificar",
    task: "Verify the implementation against the request and report a JSON decision.",
  },
] as const;

export function AgentWorkflowSettingsPanel() {
  const settings = useScopedSettings();
  const update = useUpdateScopedSettings();
  const { environment } = useSettingsScope();
  const providers = environment?.serverConfig?.providers ?? [];
  const workflow =
    settings.agentWorkflows.find((item) => item.id === settings.defaultAgentWorkflowId) ??
    settings.agentWorkflows[0];
  const enabled = !!workflow && workflow.enabled && settings.defaultAgentWorkflowId === workflow.id;
  function save(next: AgentWorkflow) {
    void update({
      agentWorkflows: workflow
        ? settings.agentWorkflows.map((item) => (item.id === workflow.id ? next : item))
        : [...settings.agentWorkflows, next],
    });
  }
  function toggle(checked: boolean) {
    if (workflow) {
      void update({
        defaultAgentWorkflowId: checked ? workflow.id : null,
        agentWorkflows: settings.agentWorkflows.map((item) =>
          item.id === workflow.id ? { ...item, enabled: checked } : item,
        ),
      });
      return;
    }
    const profile = settings.agentProfiles[0] ?? {
      id: "project-agent",
      name: "Project agent",
      description: "",
      instructions: "Follow the assigned role and report your result clearly.",
    };
    const id = `project-workflow-${Date.now().toString(36)}`;
    void update({
      agentProfiles: settings.agentProfiles.length ? settings.agentProfiles : [profile],
      defaultAgentWorkflowId: id,
      agentWorkflows: [
        ...settings.agentWorkflows,
        {
          id,
          name: "Fluxo do projeto",
          description: "",
          trigger: "manual",
          enabled: true,
          verificationRetryLimit: 1,
          steps: stages.map((stage) => ({
            ...stage,
            id: `${id}-${stage.role}`,
            agentProfileId: profile.id,
          })),
        },
      ],
    });
  }
  return (
    <SettingsSection title="Etapas dos agentes">
      <label className="flex items-center justify-between gap-4 px-4 py-3">
        <span>
          <span className="text-sm font-medium">Habilitar neste projeto</span>
          <span className="block text-xs text-muted-foreground">
            Escolha quem planeja, executa e verifica as novas conversas.
          </span>
        </span>
        <input
          type="checkbox"
          role="switch"
          aria-label="Habilitar etapas dos agentes"
          checked={enabled}
          onChange={(event) => toggle(event.target.checked)}
        />
      </label>
      {workflow ? (
        <div className="space-y-4 border-t border-border/50 px-4 py-3">
          {stages.map((stage) => {
            const step = workflow.steps.find((item) => item.role === stage.role);
            const profile =
              settings.agentProfiles.find((item) => item.id === step?.agentProfileId) ??
              settings.agentProfiles[0];
            const selection = step?.modelSelection ?? profile?.modelSelection;
            const providerId = selection?.instanceId ?? profile?.providerInstanceId;
            const provider = providers.find((item) => item.instanceId === providerId);
            function change(patch: Partial<AgentWorkflow["steps"][number]>) {
              if (!profile) return;
              const next = {
                ...stage,
                id: `${workflow!.id}-${stage.role}`,
                agentProfileId: profile.id,
                ...step,
                ...patch,
              };
              save({
                ...workflow!,
                steps: step
                  ? workflow!.steps.map((item) => (item.id === step.id ? next : item))
                  : [...workflow!.steps, next].sort(
                      (a, b) =>
                        stages.findIndex((item) => item.role === a.role) -
                        stages.findIndex((item) => item.role === b.role),
                    ),
              });
            }
            return (
              <div key={stage.role} className="space-y-2">
                <h3 className="text-sm font-medium">{stage.name}</h3>
                <div className="grid gap-2 sm:grid-cols-2">
                  <select
                    aria-label={`${stage.name}: provedor`}
                    className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                    value={providerId ?? ""}
                    onChange={(event) => {
                      const next = providers.find((item) => item.instanceId === event.target.value);
                      if (next?.models[0])
                        change({
                          modelSelection: {
                            instanceId: next.instanceId,
                            model: next.models[0].slug,
                          },
                        });
                    }}
                  >
                    <option value="" disabled>
                      Escolher provedor
                    </option>
                    {providers.map((item) => (
                      <option key={item.instanceId} value={item.instanceId}>
                        {item.displayName}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label={`${stage.name}: modelo`}
                    className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                    value={selection?.model ?? profile?.model ?? ""}
                    disabled={!provider}
                    onChange={(event) => {
                      if (provider)
                        change({
                          modelSelection: {
                            instanceId: provider.instanceId,
                            model: event.target.value,
                          },
                        });
                    }}
                  >
                    <option value="" disabled>
                      Escolher modelo
                    </option>
                    {provider?.models.map((item) => (
                      <option key={item.slug} value={item.slug}>
                        {item.name ?? item.slug}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            );
          })}
          <label className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
            Rodadas de correção após a verificação
            <Input
              aria-label="Rodadas de correção"
              type="number"
              min={0}
              max={5}
              className="w-20"
              value={workflow.verificationRetryLimit ?? 1}
              onChange={(event) =>
                save({
                  ...workflow,
                  verificationRetryLimit: Math.max(
                    0,
                    Math.min(5, Math.trunc(Number(event.target.value))),
                  ),
                })
              }
            />
          </label>
        </div>
      ) : null}
    </SettingsSection>
  );
}
