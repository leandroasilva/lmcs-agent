import { Pressable, Switch, View } from "react-native";
import type {
  AgentWorkflow,
  ServerProvider,
  ServerSettings,
  ServerSettingsPatch,
} from "@lmcstools/core";
import { AppText as Text, AppTextInput } from "../../components/AppText";
import { SettingsSection } from "./components/SettingsSection";
import { randomHex } from "../../lib/uuid";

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

export function AgentWorkflowMobileSettings(props: {
  readonly settings: ServerSettings;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly disabled: boolean;
  readonly onUpdate: (patch: ServerSettingsPatch) => void;
}) {
  const { settings } = props;
  const workflow =
    settings.agentWorkflows.find((item) => item.id === settings.defaultAgentWorkflowId) ??
    settings.agentWorkflows[0];
  function save(next: AgentWorkflow) {
    props.onUpdate({
      agentWorkflows: settings.agentWorkflows.map((item) => (item.id === next.id ? next : item)),
    });
  }
  function toggle(checked: boolean) {
    if (workflow) {
      props.onUpdate({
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
    const id = `project-workflow-${randomHex(8)}`;
    props.onUpdate({
      agentProfiles: settings.agentProfiles.length ? settings.agentProfiles : [profile],
      defaultAgentWorkflowId: id,
      agentWorkflows: [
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
      <View className="flex-row items-center justify-between px-4 py-3">
        <Text className="text-sm text-foreground">Habilitar neste projeto</Text>
        <Switch
          accessibilityLabel="Habilitar etapas dos agentes"
          disabled={props.disabled}
          value={!!workflow && workflow.enabled && settings.defaultAgentWorkflowId === workflow.id}
          onValueChange={toggle}
        />
      </View>
      {workflow ? (
        <View className="gap-4 px-4 py-3">
          {stages.map((stage) => {
            const step = workflow.steps.find((item) => item.role === stage.role);
            const profile =
              settings.agentProfiles.find((item) => item.id === step?.agentProfileId) ??
              settings.agentProfiles[0];
            const selection = step?.modelSelection ?? profile?.modelSelection;
            return (
              <View key={stage.role} className="gap-2">
                <Text className="text-sm font-t3-medium text-foreground">{stage.name}</Text>
                <View className="flex-row flex-wrap gap-2">
                  {props.providers.flatMap((provider) =>
                    provider.models.map((model) => (
                      <Pressable
                        key={`${provider.instanceId}:${model.slug}`}
                        accessibilityRole="button"
                        accessibilityState={{
                          selected:
                            selection?.instanceId === provider.instanceId &&
                            selection.model === model.slug,
                        }}
                        disabled={props.disabled}
                        className="rounded-xl bg-subtle px-3 py-2"
                        onPress={() => {
                          if (!profile) return;
                          const next = {
                            ...stage,
                            id: `${workflow.id}-${stage.role}`,
                            agentProfileId: profile.id,
                            ...step,
                            modelSelection: { instanceId: provider.instanceId, model: model.slug },
                          };
                          save({
                            ...workflow,
                            steps: step
                              ? workflow.steps.map((item) => (item.id === step.id ? next : item))
                              : [...workflow.steps, next].sort(
                                  (a, b) =>
                                    stages.findIndex((item) => item.role === a.role) -
                                    stages.findIndex((item) => item.role === b.role),
                                ),
                          });
                        }}
                      >
                        <Text
                          className={
                            selection?.instanceId === provider.instanceId &&
                            selection.model === model.slug
                              ? "text-xs text-accent"
                              : "text-xs text-foreground"
                          }
                        >
                          {provider.displayName} · {model.name ?? model.slug}
                        </Text>
                      </Pressable>
                    )),
                  )}
                </View>
              </View>
            );
          })}
          <Text className="text-xs text-foreground-muted">Rodadas de correção (0–5)</Text>
          <AppTextInput
            accessibilityLabel="Rodadas de correção"
            editable={!props.disabled}
            keyboardType="number-pad"
            value={String(workflow.verificationRetryLimit ?? 1)}
            onChangeText={(value) =>
              save({
                ...workflow,
                verificationRetryLimit: Math.max(0, Math.min(5, Math.trunc(Number(value) || 0))),
              })
            }
          />
        </View>
      ) : null}
    </SettingsSection>
  );
}
