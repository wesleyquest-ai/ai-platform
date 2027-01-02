import { cpuLabel, memoryLabel, storageLabel } from "@/lib/format-compute"

const scales: Record<string, number> = {
  n: 1e-9,
  u: 1e-6,
  m: 1e-3,
  k: 1e3,
  M: 1e6,
  G: 1e9,
  T: 1e12,
  P: 1e15,
  E: 1e18,
  Ki: 1024,
  Mi: 1024 ** 2,
  Gi: 1024 ** 3,
  Ti: 1024 ** 4,
  Pi: 1024 ** 5,
  Ei: 1024 ** 6,
}

export function quantity(raw?: string | null) {
  const match = raw?.match(/^(\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)([a-zA-Z]*)$/)
  if (!match) return null
  const value = Number(match[1]) * (match[2] ? scales[match[2]] : 1)
  return Number.isFinite(value) ? value : null
}

export function quotaLabel(key: string, value: number | null) {
  if (value == null) return "—"
  if (key.endsWith("cpu")) return cpuLabel(value)
  if (key.endsWith("storage")) return storageLabel(value)
  if (key.endsWith("memory")) return memoryLabel(value)
  return String(value)
}

export type QuotaEntry = { resource: string; used: string | null; hard: string }

// Keep CPU comparisons in whole millicores. Memory and storage are in bytes.
export function quotaValues(entry: QuotaEntry) {
  const cpu = entry.resource.endsWith("cpu")
  function read(raw: string | null) {
    const value = quantity(raw)
    return value != null && cpu ? Math.round(value * 1000) : value
  }
  const hard = read(entry.hard)
  const used = read(entry.used)
  const remaining = used == null || hard == null ? null : Math.max(0, hard - used)
  return { used, hard, remaining }
}

export function amount(key: string, value: number | null) {
  return quotaLabel(key, value != null && key.endsWith("cpu") ? value / 1000 : value)
}

export function quotaBudget(entries: QuotaEntry[] = []) {
  const available = new Map<string, number>()
  for (const entry of entries) {
    const { remaining } = quotaValues(entry)
    if (remaining == null) continue
    const key = entry.resource.replace(/^requests\./, "")
    available.set(key, Math.min(remaining, available.get(key) ?? Infinity))
  }
  function resource(key: string, label: string, needed: number) {
    const left = available.get(key)
    return { key, label, needed, left, blocked: left != null && needed > left }
  }
  return resource
}
