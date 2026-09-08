export type WorkflowSummary = {
  id: string;
  name: string;
  status: "ready" | "running" | "failed";
};

