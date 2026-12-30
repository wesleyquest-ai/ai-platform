import { active } from "./pipeline-state"
import { envs, type PipelineItem } from "./pipeline-api"
import { groupByEnvironment, type EnvironmentGroup } from "@/lib/environment-groups"

export type Group = Pick<PipelineItem, "project" | "dag"> & EnvironmentGroup<PipelineItem>
const labels = {
  "": "All pipelines",
  Failed: "Failed",
  Running: "Running",
  Paused: "Paused",
  Unavailable: "Unavailable",
}

export function version(item?: PipelineItem) {
  const h = item?.health
  return h?.checked && !h.stale && !h.snapshot?.broken ? (h.snapshot?.stamp ?? undefined) : undefined
}
export function versionDiff(row: Group) {
  const dev = version(row.dev)
  const prod = version(row.prod)
  return !!(dev && prod && dev !== prod)
}
export function matches(item: PipelineItem, status: string) {
  const h = item.health
  const s = h?.snapshot
  if (!h?.checked) return !status
  if (!s || s.broken || h.stale) return !status || status === "Unavailable"
  const state = s.runs[0]?.state ?? ""
  switch (status) {
    case "Failed":
      return state === "failed"
    case "Running":
      return active(state)
    case "Paused":
      return !!s.paused
    case "Unavailable":
      return false
    default:
      return true
  }
}
function entries(row: Group) {
  return envs.flatMap((e) => (row[e] ? [row[e]] : []))
}
function latest(row: Group) {
  return Math.max(
    0,
    ...entries(row).map((i) =>
      matches(i, "Unavailable") ? 0 : Date.parse(i.health?.snapshot?.runs[0]?.time ?? "") || 0,
    ),
  )
}
function failed(row: Group) {
  return entries(row).some((i) => matches(i, "Failed"))
}
export function pipelineRows(
  items: PipelineItem[],
  scope: string,
  env: string,
  q: string,
  status: string,
  sort: string,
) {
  const term = q.trim().toLowerCase()
  const visible = items.filter(
    (item) =>
      (!env || env === (item.environment ?? "dev")) &&
      (!scope || scope === item.project) &&
      (item.project + " " + item.dag).toLowerCase().includes(term),
  )
  const groups = groupByEnvironment(visible, (item) => item.project + ":" + item.dag)
  const all = Array.from(groups.values(), (group) => {
    const { project, dag } = group.dev ?? group.prod!
    return { project, dag, ...group }
  })
  const filtered = (value: string) => all.filter((row) => entries(row).some((i) => matches(i, value)))
  const pending = all.filter((row) => entries(row).some((i) => i.health && !i.health.checked)).length
  const options = Object.entries(labels).map(([value, label]) => ({
    value,
    label,
    count: filtered(value).length,
  }))
  const rows =
    sort === "server"
      ? all
      : filtered(status).sort(
          (a, b) =>
            (sort === "failed" ? Number(failed(b)) - Number(failed(a)) : 0) ||
            (sort === "recent" ? latest(b) - latest(a) : 0) ||
            a.project.localeCompare(b.project) ||
            a.dag.localeCompare(b.dag),
        )
  return { rows, options, pending }
}
