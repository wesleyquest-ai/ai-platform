import { apiQuery, type DemoList } from "@/lib/api"

export type Project = {
  id: string; name: string; namespace: string; team: string; environment: string; status: string
}
export type Quota = { requested: number; quota: number; actual: number; unit: string }
type Workload = { name: string; ready: number; desired: number; status: string; reason: string | null }
type ProjectDetail = { demo: true; project: Project; cpu: Quota; memory: Quota; workloads: Workload[] }

export const projectsQuery = apiQuery<DemoList<Project>>("/projects")
export const projectQuery = (id: string) => apiQuery<ProjectDetail>(`/projects/${encodeURIComponent(id)}`)
