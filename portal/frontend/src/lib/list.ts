export function compareValues(
  a: string | number | null | undefined,
  b: string | number | null | undefined,
  descending: boolean,
) {
  if (a == null || b == null) return Number(a == null) - Number(b == null)
  const order = typeof a === "number" ? a - Number(b) : a.localeCompare(String(b))
  return descending ? -order : order
}

export function pageNumber(raw: string | null) {
  return Math.min(100000, Math.max(1, Math.floor(Number(raw)) || 1))
}
