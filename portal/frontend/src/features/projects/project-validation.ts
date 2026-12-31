import type { Budget } from "../infrastructure/pool"
import { fields, max, type Field } from "./quota-input"
import type { Definition } from "./management-api"
import type { Editor } from "./project-manager"
type Quota = Definition["development"]
type Errors = Partial<Record<Field, string>>
export function requiresCapacity(mode: Editor["mode"]) {
  return mode === "create" || mode === "resources" || mode === "production"
}
export function validStorage(value: string) {
  const n = Number(value)
  return Number.isInteger(n) && n >= 1 && n <= max
}
export function validateCapacity({
  mode,
  rows,
  original,
  total,
  initial,
  development,
  production,
  advanced,
  minimum,
  usedQuota,
  inputErrors,
  prodInputErrors,
}: {
  mode: Editor["mode"]
  rows: Budget | null
  original: Quota
  total: Quota
  initial: Quota
  development: Quota
  production?: Quota
  advanced: boolean
  minimum?: Omit<Quota, "pods">
  usedQuota?: Quota
  inputErrors: Errors
  prodInputErrors: Errors
}) {
  const enableProduction = !!production
  const errors = { ...inputErrors },
    prodErrors = { ...prodInputErrors }
  const prodOnly = mode === "production"
  const previous = mode !== "create"
  const needsCapacity = requiresCapacity(mode)
  const recovering = !!previous && rows?.some((r) => r.available < original[r.request])
  const increase = (Object.keys(fields) as Field[]).some((key) => total[key] > original[key])
  const maximum = (r: NonNullable<typeof rows>[number]) =>
    Math.max(0, r.available, previous ? original[r.request] : 0)
  if (needsCapacity && rows) {
    for (const row of rows) {
      if (total[row.request] > maximum(row))
        (enableProduction ? prodErrors : errors)[row.request] ??=
          `Combined requests exceed the pool. Maximum ${row.format(maximum(row))}.`
    }
  }
  const reducing =
    mode === "resources" && Object.keys(fields).some((k) => development[k as Field] < initial[k as Field])
  if (needsCapacity) {
    for (const key of Object.keys(fields) as Field[]) {
      const floor = key === "pods" ? 1 : minimum?.[key]
      const used = usedQuota?.[key]
      const display = (value: number) => String(value / fields[key].scale)
      if (enableProduction && floor != null && production[key] < floor)
        prodErrors[key] ??= "Below the default container minimum of " + display(floor)
      if (!prodOnly && floor != null && development[key] < floor)
        errors[key] ??= `Minimum for one default container is ${display(floor)}.`
      if (mode === "resources" && development[key] < initial[key] && used != null && development[key] < used)
        errors[key] ??= `Already allocated: ${display(used)}. Release resources before reducing this quota.`
    }
  }
  if (!advanced) {
    for (const [req, limit] of [
      ["cpuRequestMillis", "cpuLimitMillis"],
      ["memoryRequestMiB", "memoryLimitMiB"],
    ] as const) {
      if (errors[limit] && !errors[req])
        errors[req] = errors[limit] + " Raise the request or set a separate limit."
    }
  }
  const mixedIncrease = recovering && increase && rows?.some((r) => total[r.request] > r.available)
  return { errors, prodErrors, maximum, recovering, reducing, mixedIncrease }
}
