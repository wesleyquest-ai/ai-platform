import { useState, useEffect } from "react"

export function useSearchTerm(value: string) {
  const [term, set] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => set(value), 250)
    return () => clearTimeout(timer)
  }, [value])
  const normalized = value.trim() ? term.trim() : ""
  return { term: normalized, searching: normalized !== value.trim() }
}
