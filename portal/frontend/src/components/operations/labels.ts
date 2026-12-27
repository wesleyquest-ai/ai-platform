import type { Operation } from "./api"

export function operationStatus(op: Operation) {
  return op.kind === "pipeline" && op.phase === "unconfirmed" ? "Unconfirmed" : op.status
}
export function operationLabels(op: Operation) {
  if (op.kind === "pipeline") return { title: op.action==="promote"?"Promote pipeline":op.action==="rollback"?"Roll back pipeline":"Run pipeline", target:[op.service??op.project,op.environment?.toUpperCase()].filter(Boolean).join(" · ") }
  if (op.kind === "registry") {
    const title =
      op.action === "assign" ? "Assign registry" : op.action === "create" ? "Create registry" : "Update registry"
    return { title, target: [op.service, op.project].filter(Boolean).join(" · ") }
  }
  const noun = op.kind === "service" || op.kind === "workspace" ? op.kind : "project"
  const verb = noun === "project" ? op.kind : op.action
  const title = verb ? verb[0].toUpperCase() + verb.slice(1) + " " + noun : "Service operation"
  const target =
    noun === "service"
      ? [op.service, op.environment?.toUpperCase()].filter(Boolean).join(" · ")
      : noun === "workspace"
        ? op.workspace
        : op.project
  return { title, target: target || op.project }
}
