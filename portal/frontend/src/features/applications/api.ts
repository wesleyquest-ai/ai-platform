import type { PortalUser } from "@/features/auth/api"
import { apiQuery } from "@/lib/api"
export type Connection = {
  probe?: string
  checked?: string | null
  last_success?: string | null
  environment?: "dev" | "prod"
  project: string
  status: string
  count: number
}
export type Application = {
  id: string
  name: string
  category: string
  integration?: string | null
  capabilities?: ("launch" | "external" | "check" | "configure")[]
  description: string
  path: string | null
  url: string | null
  status: string
  connections: Connection[]
  launch_urls?: Record<string, string>
}
export function catalogQuery(user: PortalUser | null | undefined, manage = false, project?: string) {
  const path = manage
    ? "/integrations" + (project ? "?project=" + encodeURIComponent(project) : "?health=true")
    : "/applications"
  return apiQuery<{ items: Application[] }>(path, [path, user?.id, user?.admin, user?.roles])
}
