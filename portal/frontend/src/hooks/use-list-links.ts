import { useEffect, useRef } from "react"
import { useLocation } from "react-router"

const lists = new Set([
  "/projects",
  "/workspaces",
  "/deployments",
  "/pipelines",
  "/applications",
  "/activity",
  "/registries",
])
const fields = [
  "q",
  "status",
  "state",
  "env",
  "environment",
  "service",
  "project",
  "sort",
  "scope",
  "order",
  "desc",
  "size",
  "resource",
  "hours",
  "window_end",
  "category",
]

// Only sidebar returns restore filters. Bookmarks and links keep their explicit URL.
export function useListLinks(user?: string) {
  const { pathname, search } = useLocation()
  const previous = useRef(new Map<string, string>())
  useEffect(() => {
    if (!user || !lists.has(pathname)) return
    const params = new URLSearchParams(search)
    if (["dag", "release", "workspace", "create", "registry", "section"].some((k) => params.has(k))) return
    const saved = new URLSearchParams()
    for (const key of fields) {
      const value = params.get(key)
      if (value) saved.set(key, value)
    }
    previous.current.set(user + ":" + pathname, saved.toString())
  }, [user, pathname, search])
  return (href: string) => {
    const filters = user && href !== pathname && previous.current.get(user + ":" + href)
    return filters ? href + "?" + filters : href
  }
}
