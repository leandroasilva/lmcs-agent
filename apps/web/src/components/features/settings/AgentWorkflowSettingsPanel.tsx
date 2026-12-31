import {
  usePrimarySettings,
  usePrimarySettingsAvailable,
  useUpdatePrimarySettings,
} from "~/hooks/useSettings";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { SettingsPageContainer, SettingsSection } from "./settingsLayout";
import {
  setAgentWorkflowVerificationRetryLimit,
  updateAgentWorkflowStep,
} from "@lmcstools/core/shared/agentWorkflows";

export function AgentWorkflowSettingsPanel() {
  const workflows = usePrimarySettings((settings) => settings.agentWorkflows);
  const profiles = usePrimarySettings((settings) => settings.agentProfiles);
  const updateSettings = useUpdatePrimarySettings();
  const available = usePrimarySettingsAvailable();
  return (
    <SettingsPageContainer>
      <SettingsSection title="Agent workflows">
        {!available ? (
          <p className="px-4 py-3 text-sm text-muted-foreground">
            Connect to a server to edit workflows.
          </p>
        ) : null}
        {workflows.length === 0 ? (
          <p className="px-4 py-3 text-sm text-muted-foreground">No workflows configured.</p>
        ) : null}
        {workflows.map((workflow) => (
          <div key={workflow.id} className="space-y-3 border-t border-border/50 px-4 py-3">
            <h3 className="text-sm font-medium">{workflow.name}</h3>
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              Verification retries (0–5)
              <Input
                aria-label={`${workflow.name} verification retries`}
                type="number"
                min={0}
                max={5}
                className="w-20"
                value={workflow.verificationRetryLimit ?? 1}
                onChange={(event) =>
                  void updateSettings({
                    agentWorkflows: workflows.map((item) =>
                      item.id === workflow.id
                        ? setAgentWorkflowVerificationRetryLimit(item, Number(event.target.value))
                        : item,
                    ),
                  })
                }
              />
            </label>
            {workflow.steps.map((step) => (
              <div key={step.id} className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <Input
                  aria-label={`${step.name} task`}
                  value={step.name}
                  onChange={(event) =>
                    void updateSettings({
                      agentWorkflows: workflows.map((item) =>
                        item.id === workflow.id
                          ? updateAgentWorkflowStep(item, step.id, { name: event.target.value })
                          : item,
                      ),
                    })
                  }
                />
                <select
                  aria-label={`${step.name} role`}
                  className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                  value={step.role ?? "execute"}
                  onChange={(event) =>
                    void updateSettings({
                      agentWorkflows: workflows.map((item) =>
                        item.id === workflow.id
                          ? updateAgentWorkflowStep(item, step.id, {
                              role: event.target.value as "plan" | "execute" | "verify",
                            })
                          : item,
                      ),
                    })
                  }
                >
                  <option value="plan">Plan</option>
                  <option value="execute">Execute</option>
                  <option value="verify">Verify</option>
                </select>
                <select
                  aria-label={`${step.name} agent`}
                  className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                  value={step.agentProfileId}
                  onChange={(event) =>
                    void updateSettings({
                      agentWorkflows: workflows.map((item) =>
                        item.id === workflow.id
                          ? updateAgentWorkflowStep(item, step.id, {
                              agentProfileId: event.target.value,
                            })
                          : item,
                      ),
                    })
                  }
                >
                  {profiles.map((profile) => (
                    <option key={profile.id} value={profile.id}>
                      {profile.name}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>
        ))}
      </SettingsSection>
    </SettingsPageContainer>
  );
}
