const amount = new Intl.NumberFormat("en", { maximumFractionDigits: 2 })
const percent = new Intl.NumberFormat("en", { maximumFractionDigits: 1 })

export function percentage(value: number) {
  return value > 0 && value < 0.05 ? "<0.1%" : `${percent.format(value)}%`
}

export function cpuLabel(cores: number) {
  if (cores > 0 && cores < 0.01) return cores < 0.000005 ? "<0.01 mCPU" : `${amount.format(cores * 1000)} mCPU`
  const value = amount.format(cores)
  return `${value} ${value === "1" ? "core" : "cores"}`
}

export function memoryLabel(bytes: number) {
  const gib = bytes / 2 ** 30
  if (gib > 0 && gib < 0.01) {
    const mib = bytes / 2 ** 20
    return mib < 0.005 ? "<0.01 MiB" : `${amount.format(mib)} MiB`
  }
  return `${amount.format(gib)} GiB`
}

// Round only the displayed maximum. Keep integer mCPU and MiB for validation.
export function maximumCpu(millis: number) {
  if (millis > 0 && millis < 100) return `${millis} mCPU`
  return cpuLabel(Math.floor(millis / 100) / 10)
}

export function maximumMemory(mib: number) {
  if (mib > 0 && mib < 512) return `${mib} MiB`
  return memoryLabel(Math.floor(mib / 512) * 512 * 2 ** 20)
}
