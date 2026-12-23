import { createFileRoute } from "@tanstack/react-router";

import { AgentsPage } from "../components/features/agents/AgentsPage";

export const Route = createFileRoute("/agents")({
  component: AgentsPage,
});
