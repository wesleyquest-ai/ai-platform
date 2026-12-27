import type { Operation } from "./api"

export function operationLabels(op: Operation) {
  const noun = op.kind === "service" || op.kind === "workspace" ? op.kind : "project"
  const verb = noun === "project" ? op.kind : op.action
  const title = verb ? verb[0].toUpperCase() + verb.slice(1) + " " + noun : "Service operation"
  const target = noun === "service"
    ? [op.service, op.environment?.toUpperCase()].filter(Boolean).join(" · ")
    : noun === "workspace" ? op.workspace : op.project
  return { title, target: target || op.project }
}
