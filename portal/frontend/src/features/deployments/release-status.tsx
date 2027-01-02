import { CircleAlert, LoaderCircle } from "lucide-react"
import { releaseState, failed, type Release } from "./api"

export function imageVersion(image: string) {
  const [version, digest] = (image.split("/").pop() ?? image).split("@sha256:")
  if (version.includes(":")) return version.slice(version.lastIndexOf(":") + 1)
  return digest ? digest.slice(0, 12) : version
}

function statusLabel(row: Release, progressing: boolean, shortfall: boolean) {
  if (row.stage === "stalled") return "Rollout stalled"
  if (row.stage === "scaled_down" && row.state === "Healthy") return "Scaled down"
  if (failed(row)) return "Last sync failed"
  if (row.operation === "Running") return "Syncing"
  if (row.sync !== "Synced") return row.sync
  if (progressing) return "Rolling out"
  return shortfall && row.health === "Healthy" ? "Not ready" : row.health
}

export function ReleaseStatus({ row }: { row: Release }) {
  const state = releaseState(row)
  const issue = state === "attention"
  const progressing = state === "Progressing"
  const shortfall = row.ready != null && row.desired != null && row.ready < row.desired
  const label = statusLabel(row, progressing, shortfall)
  return (
    <span
      className={
        "inline-flex items-center gap-1.5 text-xs font-medium " +
        (issue ? "text-destructive" : progressing ? "text-processing" : "text-success")
      }
    >
      {issue ? (
        <CircleAlert className="size-4 shrink-0" />
      ) : progressing ? (
        <LoaderCircle className="size-4 shrink-0 motion-safe:animate-spin" />
      ) : (
        <span className="size-2 shrink-0 rounded-full bg-success" />
      )}
      <span>
        {label}
        {shortfall && " · " + row.ready + "/" + row.desired + " ready"}
      </span>
    </span>
  )
}
