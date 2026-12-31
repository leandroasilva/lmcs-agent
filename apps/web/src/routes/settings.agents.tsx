import { createFileRoute } from "@tanstack/react-router";
import { AgentWorkflowSettingsPanel } from "~/components/features/settings/AgentWorkflowSettingsPanel";

export const Route = createFileRoute("/settings/agents")({
  component: AgentWorkflowSettingsPanel,
});
