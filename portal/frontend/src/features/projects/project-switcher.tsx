import { useDashboardQuery } from "@/lib/dashboard-query"
import { useQuery } from "@tanstack/react-query"
import { sessionQuery } from "../auth/api"
import { useProjectEnvironment } from "./environment"
import { canOpenSection } from "@/config/navigation"
import { useNavigate, useSearchParams } from "react-router"
import { Choice } from "@/components/common/filters"
import { projectOrder, usePreferences } from "./preferences"
import { projectsQuery } from "./api"

export function ProjectSwitcher({ id, section }: { id: string; section?: string }) {
  const { data, isError } = useDashboardQuery({ ...projectsQuery, staleTime: 30000, refetchInterval: false })
  const prefs = usePreferences(!!data && !data.demo)
  const { path } = useProjectEnvironment()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const user = useQuery(sessionQuery).data?.user
  const current = data?.items.find((p) => p.id === id)
  const recent = data?.items
    .filter((p) => p.id !== id && prefs.data?.[p.id]?.visited_at && !prefs.data[p.id].favorite)
    .sort(projectOrder(prefs.data))
    .slice(0, 3)
    .map((p) => p.id)
  return (
    <Choice
      searchable
      label="Switch project"
      searchLabel="Find a project"
      value={id}
      currentLabel={current?.name || id}
      className="min-w-0 w-full max-w-56 border-0 px-1 shadow-none"
      options={[
        ["$home", "Project overview"],
        ...(data?.items
          .slice()
          .sort(projectOrder(prefs.data))
          .map((p) => {
            const name = p.name === p.id ? p.name : p.name + " · " + p.id
            const label = prefs.data?.[p.id]?.favorite
              ? "★ " + name
              : recent?.includes(p.id)
                ? name + " · Recent"
                : name
            return [p.id, label] as const
          }) ?? []),
        ["$all", isError ? "Open project directory" : "All projects"],
      ]}
      onChange={(key) => {
        if (key === "$all") navigate("/projects")
        else if (key === "$home") navigate("/projects/" + encodeURIComponent(id))
        else if (key !== id)
          navigate(
            path(key, section && canOpenSection(user, key, section) ? section : "overview", params, true),
          )
      }}
    />
  )
}
