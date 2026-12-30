import { useUrlFilter } from "./use-url-filter"

export const historyRanges = ["1h", "6h", "24h", "7d"]

export function useHistoryRange() {
  const [selected, setRange] = useUrlFilter("window", "1h")
  return [historyRanges.includes(selected) ? selected : "1h", setRange] as const
}
