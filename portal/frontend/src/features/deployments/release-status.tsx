import { CircleAlert, LoaderCircle } from "lucide-react"
import { attention, failed, type Release } from "./api"

export function imageVersion(image: string) {
  const [version, digest] = (image.split("/").pop() ?? image).split("@sha256:")
  if (version.includes(":")) return version.slice(version.lastIndexOf(":") + 1)
  return digest ? digest.slice(0, 12) : version
}

export function ReleaseStatus({ row }: { row: Release }) {
  const issue = attention(row)
  const progressing = row.health === "Progressing"
  const ready = row.ready != null && row.desired != null && row.ready < row.desired
  const label = failed(row) ? "Last sync failed" : row.sync !== "Synced" ? row.sync :
    progressing ? "Rolling out" : ready && row.health === "Healthy" ? "Not ready" : row.health
  return <span className={"inline-flex items-center gap-1.5 text-xs font-medium " +
    (issue ? "text-destructive" : progressing ? "text-processing" : "text-success")}>
    {issue ? <CircleAlert className="size-4 shrink-0" /> : progressing ? <LoaderCircle className="size-4 shrink-0" /> :
      <span className="size-2 shrink-0 rounded-full bg-success" />}
    <span>{label}{ready && " · " + row.ready + "/" + row.desired + " ready"}</span>
  </span>
}
