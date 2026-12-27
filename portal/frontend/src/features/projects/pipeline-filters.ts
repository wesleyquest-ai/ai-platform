import { active } from "./pipeline-state"
import { envs, type PipelineItem } from "./pipeline-api"
export type Group = { project: string; dag: string; dev?: PipelineItem; prod?: PipelineItem }
const labels = {
  "": "All pipelines",
  Failed: "Failed",
  Running: "Running",
  Paused: "Paused",
  Unavailable: "Unavailable",
}

export function matches(item: PipelineItem, status: string) {
  const h = item.health
  const s = h?.snapshot
  const state = s?.runs[0]?.state ?? ""
  switch (status) {
    case "Failed":
      return state === "failed"
    case "Running":
      return active(state)
    case "Paused":
      return !!s?.paused && !s.broken
    case "Unavailable":
      return !!h?.checked && (!s || s.broken)
    default:
      return true
  }
}
function entries(row: Group) {
  return envs.flatMap((e) => (row[e] ? [row[e]] : []))
}
function latest(row: Group) {
  return Math.max(0, ...entries(row).map((i) => Date.parse(i.health?.snapshot?.runs[0]?.time ?? "") || 0))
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
  const groups = new Map<string, Group>()
  for (const item of items) {
    const e = item.environment ?? "dev"
    if (
      (env && env !== e) ||
      (scope && scope !== item.project) ||
      !(item.project + " " + item.dag).toLowerCase().includes(q.trim().toLowerCase())
    )
      continue
    const key = item.project + ":" + item.dag
    const group: Group = groups.get(key) ?? { project: item.project, dag: item.dag }
    group[e] = item
    groups.set(key, group)
  }
  const all = [...groups.values()]
  const filtered = (value: string) => all.filter((row) => entries(row).some((i) => matches(i, value)))
  const pending = all.filter((row) => entries(row).some((i) => i.health && !i.health.checked)).length
  const options = Object.entries(labels).map(([value, label]) => ({ value, label, count: filtered(value).length }))
  const rows = filtered(status).sort(
    (a, b) =>
      (sort === "failed" ? Number(failed(b)) - Number(failed(a)) : 0) ||
      (sort === "recent" ? latest(b) - latest(a) : 0) ||
      a.project.localeCompare(b.project) ||
      a.dag.localeCompare(b.dag),
  )
  return { rows, options, pending }
}
