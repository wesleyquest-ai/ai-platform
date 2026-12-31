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
type Application = {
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
export function launchLinks(app: Application) {
  const name = app.id === "airflow" ? "Airflow" : app.name
  const links = Object.entries(app.launch_urls ?? {})
    .filter(([, url]) => url.startsWith("https://"))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([env, url]) => ({ env, url, label: name + " " + env.toUpperCase() }))
  if (!links.length && app.url?.startsWith("https://")) {
    links.push({ env: "", url: app.url, label: app.name })
  }
  return links
}

export function catalogQuery(user: PortalUser | null | undefined, manage = false, project?: string) {
  const path = manage
    ? "/integrations" + (project ? "?project=" + encodeURIComponent(project) : "?health=true")
    : "/applications"
  const query = apiQuery<{ items: Application[] }>(path, [path, user?.id, user?.admin, user?.roles])
  return manage ? query : { ...query, staleTime: 300_000, refetchInterval: 300_000 }
}
