import { apiQuery } from "@/lib/api"

export const defaults = { cpuRequestMillis: 1000, cpuLimitMillis: 2000, memoryRequestMiB: 2048, memoryLimitMiB: 4096, pods: 10 }
export type Definition = { id: string; name: string; development: typeof defaults }
export type Options = { enabled: boolean; projects: Record<string, Definition> }
export const optionsQuery = apiQuery<Options>("/admin/projects")
