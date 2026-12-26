import { apiQuery } from "@/lib/api"

export const defaults = { cpuRequestMillis: 1000, cpuLimitMillis: 1000, memoryRequestMiB: 2048, memoryLimitMiB: 2048, pods: 10 }
export type Definition = { id: string; name: string; description?:string; production?: typeof defaults & {storageQuota: {requestsGi:number;claims:number}}; storageQuota?: { requestsGi: number; claims: number }; development: typeof defaults }
export type Options = { holds?: Record<string, Definition>; deleted?: string[]; enabled: boolean; projects: Record<string, Definition> }
export const optionsQuery = apiQuery<Options>("/admin/projects")

export function combined(dev: typeof defaults, prod?: typeof defaults) {
  const total = {...dev}
  if (prod) for (const field of Object.keys(defaults) as (keyof typeof defaults)[]) total[field] += prod[field]
  return total
}
