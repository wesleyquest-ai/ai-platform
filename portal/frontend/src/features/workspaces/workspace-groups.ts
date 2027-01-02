import { workspaceIssue, type Mine } from "./api"
import { pageNumber } from "@/lib/list"
export function workspaceGroups(
  entries: [string, Mine["projects"][string]][],
  project: string,
  state: string,
  search: string,
  requestedPage: string | null,
) {
  const term = search.trim().toLowerCase()
  const filtered = !!state || !!term
  const scoped = entries
    .filter(([id]) => !project || id === project)
    .map(([id, inv]) => {
      const items = inv?.items.filter((w) => w.name.toLowerCase().includes(term))
      return [id, inv && { ...inv, items: items ?? [] }] as const
    })
  const items = scoped.flatMap(([, inv]) => inv?.items ?? [])
  const states = new Set(["Running", "Stopped", ...items.map((w) => w.state)])
  if (state && state !== "attention" && state !== "long-running") states.add(state)
  const cutoff = Date.now() - 24 * 60 * 60 * 1000
  const longRunning = new Set(
    items.filter(
      (w) =>
        w.state === "Running" &&
        w.pods?.some((p) => p.phase === "Running" && p.started_at && Date.parse(p.started_at) <= cutoff),
    ),
  )
  const options = [
    { label: "All", value: "", count: items.length },
    { label: "Issues", value: "attention", count: items.filter(workspaceIssue).length },
    ...[...states].map((value) => ({
      label: value,
      value,
      count: items.filter((w) => w.state === value).length,
    })),
  ]
  if (longRunning.size || state === "long-running")
    options.push({ label: "Running 24h+", value: "long-running", count: longRunning.size })
  const visible = scoped
    .map(([id, inv]) => {
      const items = inv?.items
        .filter((w) =>
          state === "attention"
            ? workspaceIssue(w)
            : state === "long-running"
              ? longRunning.has(w)
              : !state || state === w.state,
        )
        .sort((a, b) => Number(workspaceIssue(b)) - Number(workspaceIssue(a)))
      return [id, inv && { ...inv, items: items ?? [] }] as const
    })
    .filter(([, inv]) => !filtered || !inv || inv.items.length)
  const size = 8
  const pages = Math.max(1, Math.ceil(visible.length / size))
  const page = Math.min(pages, pageNumber(requestedPage))
  const pageRows = visible.slice((page - 1) * size, page * size)
  const count = visible.reduce((n, [, inv]) => n + (inv?.items.length ?? 0), 0)
  return { options, visible, pages, page, pageRows, count }
}
