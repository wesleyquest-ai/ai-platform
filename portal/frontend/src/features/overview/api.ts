import { apiQuery, type DemoList } from "@/lib/api"

type Summary = {
  demo: true
  total_projects: number
  active_workspaces: number
  running_jobs: number
  registered_models: number
}
type Resources = {
  demo: true
  items: { key: "cpu" | "memory" | "gpu" | "storage"; used: number; capacity: number; unit: string }[]
  trend: { label: string; cpu: number; memory: number }[]
}
type Service = { name: string; category: string; status: string; url: string | null }
type Activity = { id: string; title: string; project: string; kind: string; status: string; occurred_at: string }

export const summaryQuery = apiQuery<Summary>("/overview/summary")
export const resourcesQuery = apiQuery<Resources>("/overview/resources")
export const servicesQuery = apiQuery<DemoList<Service>>("/overview/services")
export const activitiesQuery = apiQuery<DemoList<Activity>>("/overview/activities")
