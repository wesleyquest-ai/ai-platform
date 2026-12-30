import { useLocation, useSearchParams } from "react-router"

// Keep switches on the current history entry so Back restores the originating list.
export function useDetailTab(names: string[]) {
  const [params, set] = useSearchParams()
  const location = useLocation()
  const tab = names.find((name) => name.toLowerCase() === params.get("tab")) ?? "Overview"
  function show(value: string, changes: Record<string, string | null> = {}) {
    const next = new URLSearchParams(params)
    if (value === "Overview") next.delete("tab")
    else next.set("tab", value.toLowerCase())
    for (const [key, value] of Object.entries(changes)) {
      if (value == null) next.delete(key)
      else next.set(key, value)
    }
    set(next, { replace: true, state: location.state })
  }
  return [tab, show] as const
}
