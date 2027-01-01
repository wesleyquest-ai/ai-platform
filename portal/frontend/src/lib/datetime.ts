export function formatDateTime(value?: string | number | null) {
  if (value == null) return "—"
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString()
}
