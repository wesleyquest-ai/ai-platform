import { Box, Cpu, MemoryStick } from "lucide-react"
import { cpuLabel, memoryLabel } from "@/lib/format-compute"

import type { KubernetesProjectDetail } from "./api"

export type Quota = KubernetesProjectDetail["quotas"][number]
export type Entry = Quota["entries"][number]
export const metrics = [
  {
    key: "cpu",
    label: "CPU",
    icon: Cpu,
    format: cpuLabel,
    description: "Average CPU usage over the last 5 minutes compared with the project CPU limit.",
  },
  {
    key: "memory",
    label: "Memory",
    icon: MemoryStick,
    format: memoryLabel,
    description: "Current memory working set compared with the project memory limit.",
  },
  {
    key: "pods",
    label: "Pods",
    icon: Box,
    format: String,
    description: "Pods counted against the namespace quota. Completed Pods can still appear in Workloads.",
  },
] as const
export type Metric = (typeof metrics)[number]

export function quotaEntry(quota: Quota | undefined, metric: Metric) {
  return quota?.entries.find((e) => e.resource === (metric.key === "pods" ? "pods" : "limits." + metric.key))
}
