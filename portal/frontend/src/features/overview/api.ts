import type { ComputeResources } from "@/features/infrastructure/api"
import { apiQuery, type DemoList } from "@/lib/api"

type Resources = {
  demo: true
  items: { key: "cpu" | "memory" | "gpu" | "storage"; used: number; capacity: number; unit: string }[]
  trend: { label: string; cpu: number; memory: number }[]
}
type Service = { name: string; category: string; status: string; url: string | null }
type Activity = { id: string; title: string; project: string; kind: string; status: string; occurred_at: string }

export const resourcesQuery = apiQuery<Resources>("/overview/resources")
export const servicesQuery = apiQuery<DemoList<Service>>("/overview/services")
export const activitiesQuery = apiQuery<DemoList<Activity>>("/overview/activities")

export type OverviewUsage = {
  status: "live"
  evaluated_at: string
  usage: ComputeResources
  allocatable: ComputeResources
  projects?: Record<string, { usage: ComputeResources; limits: ComputeResources }>
  membership: { project_count: number; usage: ComputeResources; limits: ComputeResources } | null
} | { status: "disabled" }

export const overviewUsageQuery = apiQuery<OverviewUsage>("/overview/usage")
