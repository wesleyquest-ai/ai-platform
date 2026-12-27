import { useQuery } from "@tanstack/react-query"
import { projectPath } from "@/config/navigation"
import { sessionQuery } from "../auth/api"

export function useProjectEnvironment() {
  const user = useQuery(sessionQuery).data?.user?.id
  const key = (project: string) => "portal-environment:" + user + ":" + project
  function remember(project: string | undefined, env: string) {
    if (!project || !user) return
    try {
      if (env === "dev" || env === "prod") sessionStorage.setItem(key(project), env)
      else sessionStorage.removeItem(key(project))
    } catch {
      /* Storage is optional. */
    }
  }
  function path(project: string, section: string, params: URLSearchParams, switching = false) {
    const next = new URLSearchParams(params)
    if (switching) next.delete("env")
    if (user && !next.has("env")) {
      try {
        const saved = sessionStorage.getItem(key(project))
        if (saved) next.set("env", saved)
      } catch {
        /* Keep the URL defaults. */
      }
    }
    return projectPath(project, section, next)
  }
  return { remember, path }
}
