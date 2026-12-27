import { filterParams } from "@/lib/filter-params"
import { useSearchParams } from "react-router"

export function useUrlFilter(name: string, fallback = "") {
  const [params, update] = useSearchParams()
  function set(value: string) {
    update(previous => filterParams(previous, name, value === fallback ? "" : value), { replace: true })
  }
  return [params.get(name) ?? fallback, set] as const
}
