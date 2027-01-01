import { useSearchTerm } from "./use-search-term"
import { filterParams } from "@/lib/filter-params"
import { useSearchParams } from "react-router"
import { pageNumber } from "@/lib/list"

export function useListFilters(maxLength = 100) {
  const [params, set] = useSearchParams()
  const page = pageNumber(params.get("page"))
  const q = (params.get("q") ?? "").slice(0, maxLength)
  const search = useSearchTerm(q)
  function update(key: string, value: string) {
    const next = filterParams(
      params,
      key,
      value,
      key === "expanded" ? [] : ["page", "expanded", "event", "boundary", "boundary_id", "direction"],
    )
    set(next, { replace: ["q", "expanded", "project"].includes(key) })
  }
  return {
    params,
    update,
    page,
    q,
    ...search,
    go: (n: number) => update("page", n === 1 ? "" : String(n)),
    reset: (keep: Record<string, string> = {}) => set(keep),
  }
}
