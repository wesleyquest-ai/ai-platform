import { Link } from "react-router"
import { isTemporaryFailure } from "@/lib/api"
import type { Operation } from "./api"

export function SubmissionWarning({
  project,
  error,
  resource,
}: {
  project: string
  error: unknown
  resource: "pipeline" | "deployment"
}) {
  if (!isTemporaryFailure(error)) return null
  return (
    <p role="status" className="text-sm text-warning">
      Submission could not be confirmed.{" "}
      <Link className="underline" to={"/activity?" + new URLSearchParams({ project, resource })}>
        Check Activity
      </Link>{" "}
      before trying again.
    </p>
  )
}

export function ChangeGuidance({ op, now }: { op: Operation; now: number }) {
  const pipeline = op.kind === "pipeline"
  if (!pipeline && op.kind !== "service") return null
  const running = op.status === "Running"
  if (running && now - Date.parse(op.started_at) < 15 * 60 * 1000) return null
  if (!running && op.status !== "Failed" && op.status !== "Unconfirmed") return null
  const hint = pipeline
    ? op.action === "run"
      ? "Check the run and task logs in Pipelines."
      : op.action === "pause" || op.action === "resume"
        ? "Check the schedule in Airflow."
        : op.action === "delete"
          ? "Check the environment catalog and Airflow sync."
          : "Check the production DAG version and GitOps sync."
    : ["compare", "commit"].includes(op.phase)
      ? "Check the GitOps revision and sync status."
      : "Check deployment events and pod readiness."
  return (
    <p role="status" className="rounded-lg border border-warning/40 bg-warning-subtle p-3 text-sm">
      {running ? "Running for over 15 minutes. " : ""}
      {hint}{" "}
      {running ? "Follow this operation in Activity." : "Verify the current state before resubmitting."}
    </p>
  )
}
