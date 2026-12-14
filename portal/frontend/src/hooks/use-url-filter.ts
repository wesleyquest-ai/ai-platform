import { useSearchParams } from "react-router"

export function useUrlFilter(name: string, fallback = "") {
  const [params, update] = useSearchParams()
  function set(value: string) {
    update(previous => {
      const next = new URLSearchParams(previous)
      if (value === fallback) next.delete(name)
      else next.set(name, value)
      return next
    }, { replace: true })
  }
  return [params.get(name) ?? fallback, set] as const
}
