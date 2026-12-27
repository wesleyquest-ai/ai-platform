import { AirflowAccess } from "./airflow-access"
import { useState } from "react"
import { Link, useSearchParams } from "react-router"
import { useQuery } from "@tanstack/react-query"
import {
  ArrowRight,
  ChartNoAxesCombined,
  ExternalLink,
  FlaskConical,
  Workflow,
  Rocket,
  Blocks,
} from "lucide-react"
import { PageHeading } from "@/components/common/page-heading"
import { Choice, choices, SearchField, ClearFilters } from "@/components/common/filters"
import { EmptyState, QueryFeedback } from "@/components/common/feedback"
import { Refresh, RelativeTime } from "@/components/common/refresh"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { sessionQuery } from "@/features/auth/api"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { apiQuery } from "@/lib/api"
import { catalogQuery, type Application, type Connection } from "./api"

function Check({ project }: { project: string }) {
  const query = useQuery({
    ...apiQuery<{ dag: string; paused: boolean }>(
      "/projects/" + encodeURIComponent(project) + "/integrations/airflow/check",
    ),
    enabled: false,
    retry: false,
  })
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      {query.isError ? (
        <span role="alert" className="text-destructive">
          Check failed
        </span>
      ) : (
        query.data && (
          <span role="status" className="break-all">
            {query.data.dag} · {query.data.paused ? "Paused or unavailable" : "Reachable"} ·{" "}
            <RelativeTime time={query.dataUpdatedAt} />
          </span>
        )
      )}
      <Button variant="outline" size="sm" disabled={query.isFetching} onClick={() => void query.refetch()}>
        {query.isFetching ? "Checking…" : "Check connection"}
      </Button>
    </div>
  )
}

function Binding({ item }: { item: Connection }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t py-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Link
          to={"/projects/" + encodeURIComponent(item.project) + "/pipelines"}
          className="break-all font-medium hover:underline"
        >
          {item.project}
        </Link>
        <span className="text-xs text-muted-foreground">
          DEV · {item.count ? item.count + " " + (item.count === 1 ? "pipeline" : "pipelines") : item.status}
        </span>
      </div>
      {item.count > 0 && <Check project={item.project} />}
    </div>
  )
}

function ApplicationCard({ app, manage, project }: { app: Application; manage: boolean; project?: string }) {
  const access = manage && project && app.id === "airflow"
  const Icon =
    (
      { airflow: Workflow, mlflow: FlaskConical, grafana: ChartNoAxesCombined, argocd: Rocket } as Record<
        string,
        typeof Blocks
      >
    )[app.id] ?? Blocks
  return (
    <Card id={app.id} className="min-w-0 scroll-mt-20 gap-4 p-5 shadow-none target:ring-2 target:ring-primary">
      <div className="flex flex-wrap items-center gap-3">
        <div className="grid size-10 place-items-center rounded-lg bg-accent text-primary">
          <Icon size={20} />
        </div>
        <div className="min-w-32 flex-1">
          <h2 className="font-semibold">{app.name}</h2>
          <span className="text-xs text-muted-foreground">{app.category}</span>
        </div>
        {manage && !access && (
          <span
            className={app.status === "Unavailable" ? "text-sm text-destructive" : "text-sm text-muted-foreground"}
          >
            {app.status}
          </span>
        )}
      </div>
      {!manage && <p className="text-sm text-muted-foreground">{app.description}</p>}
      {access && <AirflowAccess project={project} />}
      {manage && !access && app.connections.length > 0 && (
        <div>
          {app.connections.map((c) => (
            <Binding key={c.project} item={c} />
          ))}
        </div>
      )}
      {(app.url || app.path) && (
        <div className="mt-auto flex flex-wrap items-center gap-2">
          {!access && app.path && (
            <Button size="sm" asChild>
              <Link
                to={
                  app.path +
                  (app.connections.length === 1
                    ? "?project=" + encodeURIComponent(app.connections[0].project)
                    : "")
                }
              >
                Pipelines
                <ArrowRight />
              </Link>
            </Button>
          )}
          {app.url && (
            <Button size="sm" variant="outline" asChild>
              <a target="_blank" rel="noopener noreferrer" href={app.url}>
                Open {app.name}
                <ExternalLink />
              </a>
            </Button>
          )}
        </div>
      )}
    </Card>
  )
}

export default function Applications({ manage = false, project }: { manage?: boolean; project?: string }) {
  const user = useQuery(sessionQuery).data?.user
  const query = useDashboardQuery({
    ...catalogQuery(user, manage, project),
    enabled: !!user,
    staleTime: 30000,
    refetchInterval: false,
  })
  const [params, set] = useSearchParams()
  const [category, choose] = useState("")
  const q = project ? "" : (params.get("q") ?? "")
  const items = query.data?.items ?? []
  const categories = [...new Set(items.map((i) => i.category))]
  const rows = items.filter(
    (i) =>
      (!category || i.category === category) &&
      [i.name, i.category, i.description, ...i.connections.map((c) => c.project)]
        .join(" ")
        .toLowerCase()
        .includes(q.toLowerCase().trim()),
  )
  return (
    <>
      {!project && (
        <PageHeading
          title={manage ? "Integrations" : "Applications"}
          demo={false}
          action={<Refresh updated={query.dataUpdatedAt} />}
        />
      )}
      {!project && (
        <div className="flex flex-wrap gap-2">
          <SearchField
            label={manage ? "Search integrations" : "Search applications"}
            value={q}
            onChange={(value) => set(value ? { q: value } : {}, { replace: true })}
          />
          {categories.length > 1 && (
            <Choice
              label="Category"
              value={category}
              options={[["", "All categories"], ...choices(categories)]}
              onChange={choose}
            />
          )}
          {(q || category) && (
            <ClearFilters
              clear={() => {
                choose("")
                set({})
              }}
            />
          )}
        </div>
      )}
      <QueryFeedback query={query} />
      {query.data && !rows.length && (
        <EmptyState
          message={items.length ? "No matching applications." : "No applications available for your account."}
        />
      )}
      <div className={manage ? "grid gap-4" : "grid gap-4 @2xl/main:grid-cols-2 @5xl/main:grid-cols-3"}>
        {rows.map((app) => (
          <ApplicationCard key={app.id} app={app} manage={manage} project={user?.admin ? project : undefined} />
        ))}
      </div>
    </>
  )
}
