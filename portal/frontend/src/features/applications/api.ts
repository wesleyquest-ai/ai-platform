import type { PortalUser } from "@/features/auth/api"
import { apiQuery } from "@/lib/api"
export type Connection = { project: string; status: string; count: number }
export type Application = {
  id: string
  name: string
  category: string
  description: string
  path: string | null
  url: string | null
  status: string
  connections: Connection[]
}
export function catalogQuery(user: PortalUser | null | undefined, manage = false, project?: string) {
  const path = manage
    ? "/integrations" + (project ? "?project=" + encodeURIComponent(project) : "")
    : "/applications"
  return apiQuery<{ items: Application[] }>(path, [path, user?.id, user?.admin, user?.roles])
}
