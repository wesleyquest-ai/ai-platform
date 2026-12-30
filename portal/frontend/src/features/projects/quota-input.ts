import { defaults, type Definition } from "./management-api"

type Quota = Definition["development"]
export type Field = keyof Quota
export type Inputs = Record<Field, string>
export const max = 2147483647
export const fields = {
  cpuRequestMillis: { label: "CPU requests (cores)", scale: 1000, increment: 250 },
  cpuLimitMillis: { label: "CPU limits (cores)", scale: 1000, increment: 250 },
  memoryRequestMiB: { label: "Memory requests (GiB)", scale: 1024, increment: 512 },
  memoryLimitMiB: { label: "Memory limits (GiB)", scale: 1024, increment: 512 },
  pods: { label: "Max Pods", scale: 1, increment: 1 },
}
export const presets = {
  Small: defaults,
  Medium: { cpuRequestMillis: 2000, cpuLimitMillis: 2000, memoryRequestMiB: 4096, memoryLimitMiB: 4096, pods: 20 },
  Large: { cpuRequestMillis: 4000, cpuLimitMillis: 4000, memoryRequestMiB: 8192, memoryLimitMiB: 8192, pods: 40 },
}
export type Preset = keyof typeof presets | "Custom"
const keys = Object.keys(fields) as Field[]

export function presetFor(q: Quota): Preset {
  return (Object.keys(presets) as (keyof typeof presets)[]).find(name =>
    keys.every(key => presets[name][key] === q[key])) ?? "Custom"
}

export function toInputs(q: Quota): Inputs {
  return Object.fromEntries(keys.map(key => [key, String(q[key] / fields[key].scale)])) as Inputs
}

export function parseQuota(inputs: Inputs) {
  const quota = { ...defaults }
  const errors: Partial<Record<Field, string>> = {}
  for (const key of keys) {
    const scale = fields[key].scale
    const value = Number(inputs[key])
    const scaled = Math.round(value * scale)
    // Validate by round-trip so a fractional mCPU or MiB never silently rounds.
    if (!/^\d+(?:\.\d+)?$/.test(inputs[key]) || !Number.isFinite(value) || scaled < 1 || scaled > max) {
      errors[key] = `Enter a value from ${1 / scale} to ${max / scale}.`
    } else if (scaled / scale !== value) {
      errors[key] = scale === 1 ? "Enter a whole number." :
        scale === 1000 ? "Use up to three decimal places." : "Use multiples of 1/1024 GiB, e.g. 0.125 GiB."
    }
    quota[key] = scaled
  }
  for (const [request, limit] of [["cpuRequestMillis","cpuLimitMillis"], ["memoryRequestMiB","memoryLimitMiB"]] as const) {
    if (!errors[request] && !errors[limit] && quota[request] > quota[limit])
      errors[limit] = "Limit must be at least the request."
  }
  return { quota, errors, valid: Object.keys(errors).length === 0 }
}
