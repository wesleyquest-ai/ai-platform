import { quotaBudget, type QuotaEntry } from "@/lib/quota"

type Compute = { cpu: number; memory: number; gpu: number }
export type Draft = Compute & { home: number }

export type BudgetRow = { key: string; label: string; needed: number; left: number | undefined; blocked: boolean }

export function workspaceBudget(entries: QuotaEntry[] = []) {
  const resource = quotaBudget(entries)
  function compute(cpu: number, memory: number) {
    return [
      resource("cpu", "CPU", cpu),
      resource("memory", "Memory", memory * 2 ** 20),
      resource("limits.cpu", "CPU limit", cpu),
      resource("limits.memory", "Memory limit", memory * 2 ** 20),
    ]
  }
  function preview(draft: Draft, editing = false) {
    return [
      ...compute(draft.cpu, draft.memory),
      resource("storage", "Storage", editing ? 0 : draft.home * 2 ** 30),
      resource("nvidia.com/gpu", "GPU", draft.gpu),
      resource("pods", "Pods", 1),
      resource("persistentvolumeclaims", "Volume claims", editing ? 0 : 1),
    ]
  }
  return { compute, preview }
}
