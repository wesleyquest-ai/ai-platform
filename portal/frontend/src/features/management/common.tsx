import { filterParams } from "@/lib/filter-params"
import { useSearchParams } from "react-router"
import { useState, useEffect } from "react"
import { PageHeading } from "@/components/common/page-heading"
import { Refresh } from "@/components/common/refresh"

export const panel = "min-w-0 space-y-3 rounded-xl border bg-card p-4 text-sm [overflow-wrap:anywhere]"
export const row = "flex flex-wrap items-center gap-3"
export function Heading({ title }: { title: string }) {
  return <PageHeading demo={false} title={title} action={<Refresh />} />
}

export function useAdminFilters() {
  const [params, set] = useSearchParams()
  const page = Number(params.get("page"))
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
    page: Number.isInteger(page) && page > 0 && page <= 100000 ? page : 1,
    q: (params.get("q") ?? "").slice(0, 100),
    go: (n: number) => update("page", n === 1 ? "" : String(n)),
    reset: (keep: Record<string, string> = {}) => set(keep),
  }
}
export function useSearchTerm(value: string) {
  const [term, set] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => set(value), 250)
    return () => clearTimeout(timer)
  }, [value])
  return term.trim()
}
