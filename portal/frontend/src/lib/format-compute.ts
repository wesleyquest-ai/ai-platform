const amount = new Intl.NumberFormat("en", { maximumFractionDigits: 3 })
const percent = new Intl.NumberFormat("en", { maximumFractionDigits: 1 })

export function percentage(value: number) {
  return value > 0 && value < 0.05 ? "<0.1%" : `${percent.format(value)}%`
}

function displayAmount(value: number) {
  return value > 0 && value < 0.001 ? "<0.001" : amount.format(value)
}

export function cpuLabel(cores: number) {
  const value = displayAmount(cores)
  return value + (value === "1" ? " core" : " cores")
}

export function memoryLabel(bytes: number) {
  return displayAmount(bytes / 2 ** 30) + " GiB"
}

export function storageLabel(bytes?: number) {
  if (bytes == null) return "—"
  return bytes >= 2 ** 40 ? displayAmount(bytes / 2 ** 40) + " TiB" : memoryLabel(bytes)
}

// A displayed request ceiling must never round above the available budget.
export function maximumMemory(mib: number) {
  const gib = mib / 1024
  return displayAmount(gib < 0.001 ? gib : Math.floor(gib * 1000) / 1000) + " GiB"
}

export function usagePercent(value: number | null | undefined, base: number | null | undefined) {
  return value == null || base == null || base <= 0 || !Number.isFinite(value) || !Number.isFinite(base)
    ? null
    : (value / base) * 100
}
