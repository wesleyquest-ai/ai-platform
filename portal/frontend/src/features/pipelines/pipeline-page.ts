import { pageNumber } from "@/lib/list"
import { pipelineRows } from "./pipeline-filters"
import type { PipelineItem, Directory } from "./pipeline-api"
export function directoryFilters(
  params: URLSearchParams,
  term: string,
  pins: Set<string>,
  sort: string,
  status: string,
) {
  const filters = new URLSearchParams(params)
  if (term) filters.set("q", term)
  else filters.delete("q")
  filters.delete("pin")
  if (!sort) for (const pin of pins) filters.append("pin", pin)
  filters.set("sort", sort)
  filters.set("status", status)
  filters.set("page", String(pageNumber(params.get("page"))))
  return filters
}
export function pipelinePage({
  items,
  scope,
  env,
  q,
  status,
  sort,
  pins,
  result,
  requested,
}: {
  items: PipelineItem[]
  scope: string
  env: string
  q: string
  status: string
  sort: string
  pins: Set<string>
  result: Directory | undefined
  requested: string | null
}) {
  const paged = result?.counts !== undefined
  const local = pipelineRows(items, scope, env, q, paged ? "" : status, paged ? "server" : sort)
  const rows =
    paged || sort
      ? local.rows
      : [...local.rows].sort(
          (a, b) => Number(pins.has(b.project + "/" + b.dag)) - Number(pins.has(a.project + "/" + a.dag)),
        )
  const options = local.options.map((o) => ({ ...o, count: result?.counts?.[o.value] ?? o.count }))
  const pending = result?.pending ?? local.pending
  const page = result?.page ?? Math.min(Math.max(1, Math.ceil(rows.length / 8)), pageNumber(requested))
  const total = result?.total ?? rows.length
  const visible = paged ? rows : rows.slice((page - 1) * 8, page * 8)
  return { options, pending, page, total, visible }
}
