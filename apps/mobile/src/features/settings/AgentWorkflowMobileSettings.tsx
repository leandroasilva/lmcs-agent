import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { useTranslation } from "react-i18next";
import {
  type AgentProfile,
  type AgentWorkflow,
  type AgentWorkflowStep,
  type ModelSelection,
  type ProviderOptionDescriptor,
  type ServerProvider,
  type ServerSettings,
  type ServerSettingsPatch,
  removeAgentProfileFromSettings,
} from "@lmcstools/core";

import { AppText as Text, AppTextInput } from "../../components/AppText";
import { SymbolView } from "../../components/AppSymbol";
import { randomHex } from "../../lib/uuid";
import {
  applyProviderOptionSelection,
  resolveProviderOptionDescriptors,
} from "../../lib/providerOptions";
import { SettingsSection } from "./components/SettingsSection";

const WORKFLOW_ROLES = ["plan", "execute", "verify"] as const;

export function AgentWorkflowMobileSettings(props: {
  readonly settings: ServerSettings;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly disabled: boolean;
  readonly onUpdate: (patch: ServerSettingsPatch) => void;
}) {
  const { t } = useTranslation();
  const { settings } = props;
  const [workspaceId, setWorkspaceId] = useState("");
  const [workspaceName, setWorkspaceName] = useState("");
  const agentProfiles = settings.agentProfiles.filter(
    (profile) => !workspaceId || profile.workspaceId === workspaceId,
  );
  const agentWorkflows = settings.agentWorkflows.filter(
    (workflow) => !workspaceId || workflow.workspaceId === workspaceId,
  );
  const updateProfile = (profileId: string, update: (profile: AgentProfile) => AgentProfile) =>
    props.onUpdate({
      agentProfiles: settings.agentProfiles.map((profile) =>
        profile.id === profileId ? update(profile) : profile,
      ),
    });
  const updateWorkflow = (workflowId: string, update: (workflow: AgentWorkflow) => AgentWorkflow) =>
    props.onUpdate({
      agentWorkflows: settings.agentWorkflows.map((workflow) =>
        workflow.id === workflowId ? update(workflow) : workflow,
      ),
    });
  const addProfile = () => {
    if (settings.agentProfiles.length >= 100) return;
    props.onUpdate({
      agentProfiles: [
        ...settings.agentProfiles,
        {
          id: `agent-${randomHex(8)}`,
          name: t("settings.serverControls.newAgentName"),
          description: "",
          instructions: t("settings.serverControls.newAgentInstructions"),
          ...(workspaceId ? { workspaceId } : {}),
        },
      ],
    });
  };
  const removeProfile = (profileId: string) => {
    props.onUpdate(removeAgentProfileFromSettings(settings, profileId));
  };
  const addWorkflow = () => {
    const firstProfile = agentProfiles[0];
    if (!firstProfile || settings.agentWorkflows.length >= 100) return;
    const id = `workflow-${randomHex(8)}`;
    props.onUpdate({
      agentWorkflows: [
        ...settings.agentWorkflows,
        {
          id,
          name: t("settings.serverControls.newAgentWorkflowName"),
          description: "",
          trigger: "manual",
          enabled: true,
          ...(workspaceId ? { workspaceId } : {}),
          verificationRetryLimit: 1,
          steps: WORKFLOW_ROLES.map((role) => ({
            id: `${id}-${role}`,
            name: t(`settings.serverControls.agentRole.${role}`),
            agentProfileId: firstProfile.id,
            task: t(`settings.serverControls.agentRoleTask.${role}`),
            role,
          })),
        },
      ],
    });
  };

  return (
    <>
      <SettingsSection title={t("settings.serverControls.agentWorkspace")}>
        <AppTextInput
          value={workspaceName}
          onChangeText={setWorkspaceName}
          placeholder={t("settings.serverControls.agentWorkspaceName")}
        />
        <Pressable
          accessibilityRole="button"
          disabled={props.disabled || !workspaceName.trim()}
          onPress={() => {
            const id = `agent-workspace-${randomHex(8)}`;
            props.onUpdate({
              agentWorkspaces: [
                ...settings.agentWorkspaces,
                { id, name: workspaceName.trim(), description: "" },
              ],
            });
            setWorkspaceId(id);
            setWorkspaceName("");
          }}
          className="self-start rounded-full bg-subtle px-3 py-2 active:opacity-70"
        >
          <Text className="text-sm font-t3-medium text-foreground">
            {t("settings.serverControls.addAgentWorkspace")}
          </Text>
        </Pressable>
        <View className="gap-2 px-4 py-2">
          {settings.agentWorkspaces.map((workspace) => (
            <View key={workspace.id} className="gap-2 rounded-xl bg-subtle p-3">
              <Pressable accessibilityRole="button" onPress={() => setWorkspaceId(workspace.id)}>
                <Text
                  className={
                    workspaceId === workspace.id
                      ? "text-sm font-t3-medium text-accent"
                      : "text-sm text-foreground"
                  }
                >
                  {workspace.name}
                </Text>
              </Pressable>
              <Text className="text-xs text-foreground-muted">
                {t("settings.serverControls.workspaceDefaultTeam")}
              </Text>
              <View className="flex-row flex-wrap gap-2">
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: !workspace.defaultWorkflowId }}
                  disabled={props.disabled}
                  onPress={() =>
                    props.onUpdate({
                      agentWorkspaces: settings.agentWorkspaces.map((item) =>
                        item.id === workspace.id ? { ...item, defaultWorkflowId: null } : item,
                      ),
                    })
                  }
                  className="rounded-full bg-background px-3 py-2"
                >
                  <Text className="text-xs text-foreground">
                    {t("settings.serverControls.noAutomaticAgentTeam")}
                  </Text>
                </Pressable>
                {settings.agentWorkflows
                  .filter((workflow) => workflow.workspaceId === workspace.id)
                  .map((workflow) => (
                    <Pressable
                      key={workflow.id}
                      accessibilityRole="button"
                      accessibilityState={{ selected: workspace.defaultWorkflowId === workflow.id }}
                      disabled={props.disabled}
                      onPress={() =>
                        props.onUpdate({
                          agentWorkspaces: settings.agentWorkspaces.map((item) =>
                            item.id === workspace.id
                              ? { ...item, defaultWorkflowId: workflow.id }
                              : item,
                          ),
                        })
                      }
                      className="rounded-full bg-background px-3 py-2"
                    >
                      <Text className="text-xs text-foreground">{workflow.name}</Text>
                    </Pressable>
                  ))}
              </View>
            </View>
          ))}
        </View>
      </SettingsSection>
      <SettingsSection
        title={t("settings.serverControls.agentProfiles")}
        trailing={
          <Pressable
            accessibilityRole="button"
            className="rounded-full bg-subtle px-3 py-2 active:opacity-70"
            disabled={props.disabled || agentProfiles.length >= 100}
            onPress={addProfile}
          >
            <Text className="text-sm font-t3-medium text-foreground">
              {t("settings.serverControls.addAgent")}
            </Text>
          </Pressable>
        }
      >
        {agentProfiles.length === 0 ? (
          <Text className="px-4 py-3 text-sm text-foreground-muted">
            {t("settings.serverControls.noAgentProfiles")}
          </Text>
        ) : null}
        {agentProfiles.map((profile, index) => (
          <AgentProfileCard
            key={profile.id}
            profile={profile}
            providers={props.providers}
            disabled={props.disabled}
            separated={index > 0}
            onChange={(update) => updateProfile(profile.id, update)}
            onRemove={() => removeProfile(profile.id)}
          />
        ))}
      </SettingsSection>
      <SettingsSection
        title={t("settings.serverControls.agentWorkflowTeams")}
        trailing={
          <Pressable
            accessibilityRole="button"
            className="rounded-full bg-subtle px-3 py-2 active:opacity-70"
            disabled={props.disabled || agentProfiles.length === 0 || agentWorkflows.length >= 100}
            onPress={addWorkflow}
          >
            <Text className="text-sm font-t3-medium text-foreground">
              {t("settings.serverControls.addAgentWorkflow")}
            </Text>
          </Pressable>
        }
      >
        {agentProfiles.length === 0 ? (
          <Text className="px-4 py-3 text-sm text-foreground-muted">
            {t("settings.serverControls.createAgentBeforeWorkflow")}
          </Text>
        ) : null}
        {agentWorkflows.map((workflow, index) => (
          <AgentWorkflowCard
            key={workflow.id}
            workflow={workflow}
            profiles={agentProfiles}
            providers={props.providers}
            disabled={props.disabled}
            separated={index > 0 || settings.agentProfiles.length === 0}
            onChange={(update) => updateWorkflow(workflow.id, update)}
            onRemove={() => {
              const agentWorkflows = settings.agentWorkflows.filter(
                (item) => item.id !== workflow.id,
              );
              props.onUpdate({
                agentWorkflows,
                agentWorkspaces: settings.agentWorkspaces.map((workspace) =>
                  workspace.defaultWorkflowId === workflow.id
                    ? { ...workspace, defaultWorkflowId: null }
                    : workspace,
                ),
                ...(settings.defaultAgentWorkflowId === workflow.id
                  ? { defaultAgentWorkflowId: null }
                  : {}),
              });
            }}
          />
        ))}
      </SettingsSection>
    </>
  );
}

function AgentProfileCard(props: {
  readonly profile: AgentProfile;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly disabled: boolean;
  readonly separated: boolean;
  readonly onChange: (update: (profile: AgentProfile) => AgentProfile) => void;
  readonly onRemove: () => void;
}) {
  const { t } = useTranslation();
  const [providerPickerOpen, setProviderPickerOpen] = useState(false);
  const [openOptionId, setOpenOptionId] = useState<string | null>(null);
  const [name, setName] = useState(props.profile.name);
  const [description, setDescription] = useState(props.profile.description);
  const [model, setModel] = useState(
    props.profile.modelSelection?.model ?? props.profile.model ?? "",
  );
  const [instructions, setInstructions] = useState(props.profile.instructions);
  useEffect(() => setName(props.profile.name), [props.profile.name]);
  useEffect(() => setDescription(props.profile.description), [props.profile.description]);
  useEffect(
    () => setModel(props.profile.modelSelection?.model ?? props.profile.model ?? ""),
    [props.profile.model, props.profile.modelSelection?.model],
  );
  useEffect(() => setInstructions(props.profile.instructions), [props.profile.instructions]);
  const selectedProviderId =
    props.profile.modelSelection?.instanceId ?? props.profile.providerInstanceId;
  const selectedProvider = props.providers.find(
    (provider) => provider.instanceId === selectedProviderId,
  );
  const selectedModel = selectedProvider?.models.find(
    (entry) => entry.slug === (props.profile.modelSelection?.model ?? props.profile.model),
  );
  const optionDescriptors = resolveProviderOptionDescriptors({
    capabilities: selectedModel?.capabilities ?? null,
    selections: props.profile.modelSelection?.options,
  });
  const updateModel = () =>
    props.onChange((profile) => {
      const { modelSelection, ...rest } = profile;
      return {
        ...rest,
        model,
        ...(selectedProviderId && model
          ? {
              modelSelection: {
                instanceId: selectedProviderId,
                model,
                ...(modelSelection?.instanceId === selectedProviderId &&
                modelSelection.model === model &&
                modelSelection.options
                  ? { options: modelSelection.options }
                  : {}),
              },
            }
          : {}),
      };
    });

  return (
    <View className={props.separated ? "gap-2 border-t border-border-subtle p-4" : "gap-2 p-4"}>
      <AppTextInput
        accessibilityLabel={t("settings.serverControls.agentName")}
        value={name}
        editable={!props.disabled}
        onChangeText={setName}
        onEndEditing={() =>
          name.trim() && props.onChange((profile) => ({ ...profile, name: name.trim() }))
        }
        placeholder={t("settings.serverControls.agentName")}
      />
      <AppTextInput
        accessibilityLabel={t("settings.serverControls.agentDescription")}
        value={description}
        editable={!props.disabled}
        onChangeText={setDescription}
        onEndEditing={() =>
          props.onChange((profile) => ({ ...profile, description: description.trim() }))
        }
        placeholder={t("settings.serverControls.agentDescription")}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("settings.serverControls.agentProvider")}
        disabled={props.disabled}
        className="rounded-xl border border-input-border bg-input px-3.5 py-3"
        onPress={() => setProviderPickerOpen((open) => !open)}
      >
        <Text className="text-base text-foreground">
          {selectedProvider?.displayName ??
            selectedProviderId ??
            t("settings.serverControls.chooseProvider")}
        </Text>
      </Pressable>
      {providerPickerOpen ? (
        <View className="rounded-xl border border-border bg-surface p-1">
          {props.providers.map((provider) => (
            <Pressable
              key={provider.instanceId}
              accessibilityRole="button"
              className="rounded-lg px-3 py-2 active:bg-subtle"
              onPress={() => {
                props.onChange((profile) => ({
                  ...profile,
                  providerInstanceId: provider.instanceId,
                  modelSelection: undefined,
                  ...(profile.modelSelection?.model || profile.model
                    ? {
                        modelSelection: {
                          instanceId: provider.instanceId,
                          model: profile.modelSelection?.model ?? profile.model!,
                          ...(profile.modelSelection?.instanceId === provider.instanceId &&
                          profile.modelSelection.options
                            ? { options: profile.modelSelection.options }
                            : {}),
                        },
                      }
                    : {}),
                }));
                setProviderPickerOpen(false);
              }}
            >
              <Text className="text-sm text-foreground">{provider.displayName}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      <AppTextInput
        accessibilityLabel={t("settings.serverControls.agentModel")}
        value={model}
        editable={!props.disabled}
        onChangeText={setModel}
        onEndEditing={updateModel}
        placeholder={t("settings.serverControls.agentModel")}
        autoCapitalize="none"
        autoCorrect={false}
      />
      {optionDescriptors.map((descriptor) => (
        <AgentModelOption
          key={descriptor.id}
          descriptor={descriptor}
          open={openOptionId === descriptor.id}
          disabled={props.disabled || !selectedProviderId || !model}
          onToggleOpen={() =>
            setOpenOptionId((current) => (current === descriptor.id ? null : descriptor.id))
          }
          onChange={(value) => {
            const options = applyProviderOptionSelection(optionDescriptors, {
              id: descriptor.id,
              value,
            });
            if (options === null || !selectedProviderId || !model) return;
            props.onChange((profile) => ({
              ...profile,
              modelSelection: {
                instanceId: selectedProviderId,
                model,
                ...(options.length > 0 ? { options } : {}),
              },
            }));
            setOpenOptionId(null);
          }}
        />
      ))}
      <AppTextInput
        accessibilityLabel={t("settings.serverControls.agentInstructions")}
        value={instructions}
        editable={!props.disabled}
        onChangeText={setInstructions}
        onEndEditing={() =>
          instructions.trim() &&
          props.onChange((profile) => ({ ...profile, instructions: instructions.trim() }))
        }
        placeholder={t("settings.serverControls.agentInstructions")}
        multiline
        textAlignVertical="top"
        className="min-h-24"
      />
      <Pressable
        accessibilityRole="button"
        disabled={props.disabled}
        className="self-start rounded-lg px-2 py-2 active:bg-subtle"
        onPress={props.onRemove}
      >
        <Text className="text-sm text-danger">{t("settings.serverControls.removeAgent")}</Text>
      </Pressable>
    </View>
  );
}

function AgentWorkflowCard(props: {
  readonly workflow: AgentWorkflow;
  readonly profiles: ReadonlyArray<AgentProfile>;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly disabled: boolean;
  readonly separated: boolean;
  readonly onChange: (update: (workflow: AgentWorkflow) => AgentWorkflow) => void;
  readonly onRemove: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(props.workflow.name);
  useEffect(() => setName(props.workflow.name), [props.workflow.name]);
  const updateStep = (stepId: string, update: (step: AgentWorkflowStep) => AgentWorkflowStep) =>
    props.onChange((workflow) => ({
      ...workflow,
      steps: workflow.steps.map((step) => (step.id === stepId ? update(step) : step)),
    }));
  const cycleProfile = (step: AgentWorkflowStep) => {
    const currentIndex = props.profiles.findIndex((profile) => profile.id === step.agentProfileId);
    const next = props.profiles[(currentIndex + 1) % props.profiles.length];
    if (next) updateStep(step.id, (current) => ({ ...current, agentProfileId: next.id }));
  };

  return (
    <View className={props.separated ? "gap-2 border-t border-border-subtle p-4" : "gap-2 p-4"}>
      <AppTextInput
        accessibilityLabel={t("settings.serverControls.workflowName")}
        value={name}
        editable={!props.disabled}
        onChangeText={setName}
        onEndEditing={() =>
          name.trim() && props.onChange((workflow) => ({ ...workflow, name: name.trim() }))
        }
        placeholder={t("settings.serverControls.workflowName")}
      />
      {props.workflow.steps.map((step) => {
        const profile = props.profiles.find((item) => item.id === step.agentProfileId);
        const inheritedModelSelection =
          profile?.modelSelection ??
          (profile?.providerInstanceId && profile.model
            ? { instanceId: profile.providerInstanceId, model: profile.model }
            : undefined);
        return (
          <WorkflowStepCard
            key={step.id}
            step={step}
            profileName={profile?.name ?? "?"}
            modelName={
              profile?.modelSelection?.model ??
              profile?.model ??
              t("settings.serverControls.agentModel")
            }
            modelSelection={step.modelSelection ?? inheritedModelSelection}
            modelOptions={props.providers.flatMap((provider) =>
              provider.models.map((model) => ({
                instanceId: provider.instanceId,
                providerName: provider.displayName ?? provider.driverKind,
                model: model.slug,
                modelName: model.name ?? model.slug,
              })),
            )}
            onChangeModelSelection={(modelSelection) =>
              updateStep(step.id, (current) => ({ ...current, modelSelection }))
            }
            disabled={props.disabled}
            profilesCanCycle={props.profiles.length > 1}
            onCycleProfile={() => cycleProfile(step)}
            onChangeTask={(task) => updateStep(step.id, (current) => ({ ...current, task }))}
          />
        );
      })}
      <View className="flex-row items-center justify-between">
        <Text className="text-sm text-foreground-muted">
          {t("settings.serverControls.verificationRetries", {
            count: props.workflow.verificationRetryLimit ?? 1,
          })}
        </Text>
        <View className="flex-row items-center gap-3">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("settings.serverControls.decreaseRetries")}
            disabled={props.disabled || (props.workflow.verificationRetryLimit ?? 1) <= 0}
            className="size-9 items-center justify-center rounded-full bg-subtle active:opacity-70"
            onPress={() =>
              props.onChange((workflow) => ({
                ...workflow,
                verificationRetryLimit: Math.max(0, (workflow.verificationRetryLimit ?? 1) - 1),
              }))
            }
          >
            <Text className="text-lg text-foreground">−</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("settings.serverControls.increaseRetries")}
            disabled={props.disabled || (props.workflow.verificationRetryLimit ?? 1) >= 5}
            className="size-9 items-center justify-center rounded-full bg-subtle active:opacity-70"
            onPress={() =>
              props.onChange((workflow) => ({
                ...workflow,
                verificationRetryLimit: Math.min(5, (workflow.verificationRetryLimit ?? 1) + 1),
              }))
            }
          >
            <Text className="text-lg text-foreground">+</Text>
          </Pressable>
        </View>
      </View>
      <Pressable
        accessibilityRole="button"
        disabled={props.disabled}
        className="self-start rounded-lg px-2 py-2 active:bg-subtle"
        onPress={props.onRemove}
      >
        <Text className="text-sm text-danger">
          {t("settings.serverControls.removeAgentWorkflow")}
        </Text>
      </Pressable>
    </View>
  );
}

function AgentModelOption(props: {
  readonly descriptor: ProviderOptionDescriptor;
  readonly open: boolean;
  readonly disabled: boolean;
  readonly onToggleOpen: () => void;
  readonly onChange: (value: string | boolean) => void;
}) {
  const { t } = useTranslation();
  const { descriptor } = props;
  const currentValue = descriptor.currentValue;
  const currentLabel =
    descriptor.type === "select"
      ? (descriptor.options.find((option) => option.id === currentValue)?.label ??
        descriptor.options[0]?.label ??
        "")
      : currentValue === true
        ? t("settings.serverControls.optionOn")
        : t("settings.serverControls.optionOff");
  return (
    <View className="gap-1">
      <Text className="px-1 text-xs text-foreground-muted">{descriptor.label}</Text>
      {descriptor.type === "boolean" ? (
        <Pressable
          accessibilityRole="switch"
          accessibilityState={{ checked: currentValue === true, disabled: props.disabled }}
          disabled={props.disabled}
          className="flex-row items-center justify-between rounded-xl border border-input-border bg-input px-3.5 py-3"
          onPress={() => props.onChange(currentValue !== true)}
        >
          <Text className="text-base text-foreground">{currentLabel}</Text>
          <SymbolView
            name={currentValue === true ? "checkmark.circle" : "circle"}
            size={18}
            tintColorClassName={currentValue === true ? "accent-icon" : "accent-icon-muted"}
            type="monochrome"
          />
        </Pressable>
      ) : (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${descriptor.label}: ${currentLabel}`}
            disabled={props.disabled}
            className="flex-row items-center justify-between rounded-xl border border-input-border bg-input px-3.5 py-3"
            onPress={props.onToggleOpen}
          >
            <Text className="text-base text-foreground">{currentLabel}</Text>
            <SymbolView
              name="chevron.down"
              size={14}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
          </Pressable>
          {props.open ? (
            <View className="rounded-xl border border-border bg-surface p-1">
              {descriptor.options.map((option) => (
                <Pressable
                  key={option.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected: currentValue === option.id }}
                  className="rounded-lg px-3 py-2 active:bg-subtle"
                  onPress={() => props.onChange(option.id)}
                >
                  <Text className="text-sm text-foreground">{option.label}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
        </>
      )}
    </View>
  );
}

function WorkflowStepCard(props: {
  readonly step: AgentWorkflowStep;
  readonly profileName: string;
  readonly modelName: string;
  readonly modelSelection: ModelSelection | undefined;
  readonly modelOptions: ReadonlyArray<{
    readonly instanceId: ModelSelection["instanceId"];
    readonly providerName: string;
    readonly model: string;
    readonly modelName: string;
  }>;
  readonly onChangeModelSelection: (selection: ModelSelection) => void;
  readonly disabled: boolean;
  readonly profilesCanCycle: boolean;
  readonly onCycleProfile: () => void;
  readonly onChangeTask: (task: string) => void;
}) {
  const { t } = useTranslation();
  const [task, setTask] = useState(props.step.task);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  useEffect(() => setTask(props.step.task), [props.step.task]);
  return (
    <View className="gap-1 rounded-xl bg-subtle p-3">
      <Text className="text-xs font-t3-medium text-foreground-muted">
        {t(`settings.serverControls.agentRole.${props.step.role ?? "execute"}`)}
      </Text>
      <Pressable
        accessibilityRole="button"
        disabled={props.disabled || !props.profilesCanCycle}
        className="flex-row items-center justify-between rounded-lg px-2 py-2 active:bg-surface"
        onPress={props.onCycleProfile}
      >
        <Text className="text-sm text-foreground">
          {props.profileName} · {props.modelName}
        </Text>
        <SymbolView
          name="chevron.right"
          size={13}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${t("settings.serverControls.agentModel")}: ${props.modelName}`}
        disabled={props.disabled || props.modelOptions.length === 0}
        className="rounded-lg border border-input-border bg-input px-3 py-2.5"
        onPress={() => setModelPickerOpen((open) => !open)}
      >
        <Text className="text-sm text-foreground">
          {props.modelSelection
            ? `${props.modelOptions.find((option) => option.instanceId === props.modelSelection?.instanceId && option.model === props.modelSelection?.model)?.providerName ?? "Provider"} · ${props.modelName}`
            : props.modelName}
        </Text>
      </Pressable>
      {modelPickerOpen ? (
        <View className="max-h-56 gap-1 rounded-xl border border-border bg-surface p-2">
          {props.modelOptions.map((option) => (
            <Pressable
              key={`${option.instanceId}:${option.model}`}
              accessibilityRole="button"
              accessibilityState={{
                selected:
                  props.modelSelection?.instanceId === option.instanceId &&
                  props.modelSelection.model === option.model,
              }}
              className="rounded-lg px-3 py-2 active:bg-subtle"
              onPress={() => {
                props.onChangeModelSelection({
                  instanceId: option.instanceId,
                  model: option.model,
                });
                setModelPickerOpen(false);
              }}
            >
              <Text className="text-sm text-foreground">
                {option.providerName} · {option.modelName}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      <AppTextInput
        accessibilityLabel={t("settings.serverControls.workflowTask", { name: props.step.name })}
        value={task}
        editable={!props.disabled}
        onChangeText={setTask}
        onEndEditing={() => task.trim() && props.onChangeTask(task.trim())}
        placeholder={t("settings.serverControls.workflowTaskPlaceholder")}
        multiline
        textAlignVertical="top"
        className="min-h-20"
      />
    </View>
  );
}
