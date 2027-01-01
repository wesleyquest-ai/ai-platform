import { useSearchTerm } from "@/hooks/use-search-term"
import { ProjectTable } from "./project-table"
import { SummaryCards } from "@/components/common/summary-cards"
import { operationLabels } from "@/components/operations/labels"
import { EmptyState, QueryFeedback } from "@/components/common/feedback"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { apiQuery } from "@/lib/api"
import { pageNumber } from "@/lib/list"
import { keepPreviousData } from "@tanstack/react-query"
import { useNavigate, useSearchParams } from "react-router"
import { Button } from "@/components/ui/button"
import { sessionQuery } from "../auth/api"
import { Plus } from "lucide-react"
import { latestProjects } from "@/components/operations/api"
import { useQuery } from "@tanstack/react-query"
import { Link } from "react-router"
import { PageHeading } from "@/components/common/page-heading"
import { StatusBadge } from "@/components/common/status-badge"
import { Refresh } from "@/components/common/refresh"
import { attentionStatuses, type ProjectDirectory } from "./api"

function RecentOperations() {
  const query = useDashboardQuery(latestProjects)
  const items = query.data?.items.filter((op) => op.status !== "Succeeded") ?? []
  if (!items.length) return <QueryFeedback query={query} />
  return (
    <section className="rounded-xl border bg-card p-4 text-sm">
      <div className="mb-2 flex justify-between">
        <strong>Project operations</strong>
        <Link className="text-primary underline" to="/activity?resource=project">
          View activity
        </Link>
      </div>
      <QueryFeedback query={query} />
      {items.map((op) => (
        <Link
          className="flex flex-wrap items-center gap-3 py-2 hover:underline"
          key={op.id}
          to={"/activity?" + new URLSearchParams({ resource: "project", operation: op.id })}
        >
          <StatusBadge status={op.status} />
          <span>{operationLabels(op).title}</span>
          {op.project}
        </Link>
      ))}
    </section>
  )
}

export function Projects() {
  const navigate = useNavigate()
  const session = useQuery(sessionQuery)
  const [params] = useSearchParams()
  const sort = params.get("order") ?? ""
  const size = params.get("size") ?? "10"
  const server =
    (!params.get("scope") || params.get("scope") === "all") &&
    ["", "name", "namespace", "status"].includes(sort)
  const {term,searching} = useSearchTerm(params.get("q") ?? "")
  const filters = new URLSearchParams({
    page: String(pageNumber(params.get("page"))),
    size: ["10", "25", "50"].includes(size) ? size : "10",
    sort,
    desc: String(params.get("desc") === "1"),
    q: term,
    status: params.get("status") ?? "",
  })
  const url = server ? "/projects?" + filters : "/projects"
  const query = useDashboardQuery({
    ...apiQuery<ProjectDirectory>(url, ["/projects", "directory", session.data?.user?.id, url]),
    enabled: !server || !searching,
    placeholderData: keepPreviousData,
  })

  const projects = query.data
  const counts = projects && !projects.demo ? projects.counts : undefined
  const total = counts ? Object.values(counts).reduce((n, v) => n + v, 0) : projects?.items.length
  const statuses = ["", "Healthy", "No workloads", "attention"]
  const operator = projects?.demo === false && session.data?.user?.admin
  return (
    <>
      <PageHeading
        title="Projects"
        demo={projects?.demo ?? false}
        action={
          <>
            {operator && (
              <Button onClick={() => navigate("/projects/new")}>
                <Plus /> New project
              </Button>
            )}
            <Refresh updated={query.dataUpdatedAt} />
          </>
        }
      />
      <QueryFeedback query={query} />

      {projects && !projects.demo && (
        <SummaryCards
          selected={statuses.indexOf(params.get("status") ?? "")}
          links={statuses.map(status=>{
            const next = new URLSearchParams(params)
            for (const key of ["page","scope","q","status"]) next.delete(key)
            if (status) next.set("status",status)
            return "/projects" + (next.size ? "?" + next : "")
          })}
          items={[
            ["Total projects", total],
            [
              "Healthy projects",
              counts ? (counts.Healthy ?? 0) : projects.items.filter((p) => p.status === "Healthy").length,
            ],
            [
              "No workloads",
              counts
                ? (counts["No workloads"] ?? 0)
                : projects.items.filter((p) => p.status === "No workloads").length,
            ],
            [
              "Needs attention",
              counts
                ? Array.from(attentionStatuses).reduce((n, s) => n + (counts[s] ?? 0), 0)
                : projects.items.filter((p) => attentionStatuses.has(p.status)).length,
            ],
          ]}
        />
      )}
      {operator && <RecentOperations />}
      {projects && !total && (
        <EmptyState
          message={
            operator ? "Create a project to begin." : "Ask a project owner to add your account to a project."
          }
        />
      )}
      {projects && !!total && (
        <ProjectTable
          busy={(server && searching) || query.isPlaceholderData}
          projects={projects}
          edit={operator ? ({ id, mode }) => navigate(`/projects/${id}/settings?section=${mode}`) : undefined}
        />
      )}
    </>
  )
}
