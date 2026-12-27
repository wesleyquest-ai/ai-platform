import { Link, useSearchParams } from "react-router"
import { apiQuery } from "@/lib/api"
import { useDashboardQuery, runningRefreshMs, dashboardRefreshMs } from "@/lib/dashboard-query"
import { pageNumber } from "@/lib/list"
import { filterParams } from "@/lib/filter-params"
import { Pagination } from "@/components/common/pagination"
import { Choice, choices, SearchField, ClearFilters } from "@/components/common/filters"
import { PageHeading } from "@/components/common/page-heading"
import { QueryFeedback, EmptyState } from "@/components/common/feedback"
import { RelativeTime, Refresh } from "@/components/common/refresh"
import { Card } from "@/components/ui/card"
import { ChevronRight, Workflow } from "lucide-react"
import { State, active, type History } from "./pipelines"
import { pipelineDirectory, pipelineLink, type PipelineItem } from "./pipeline-api"

function Row({ item }: { item: PipelineItem }) {
  const path =
    "/projects/" +
    encodeURIComponent(item.project) +
    "/pipelines/" +
    encodeURIComponent(item.dag) +
    "/runs?offset=0"
  const query = useDashboardQuery({
    ...apiQuery<History>(path),
    retry: false,
    staleTime: 5000,
    refetchInterval: (q) =>
      q.state.data?.runs.some((r) => active(r.state)) ? runningRefreshMs : dashboardRefreshMs,
  })
  const latest = query.data?.runs[0]
  return (
    <Link
      className="focus-ring flex flex-wrap items-center gap-3 p-4 text-sm hover:bg-muted/50"
      to={pipelineLink(item)}
    >
      <Workflow className="size-4 text-muted-foreground" />
      <div className="min-w-32 flex-1 break-all">
        <strong>{item.dag}</strong>
        <p className="text-xs text-muted-foreground">{item.project} · DEV</p>
      </div>
      <div className="text-right">
        {query.isError ? (
          "Status unavailable"
        ) : query.isPending ? (
          "Loading…"
        ) : (
          <>
            {query.data?.paused && <span className="mr-2 text-muted-foreground">Paused</span>}
            {latest ? (
              <>
                <State state={latest.state} />
                <div>
                  <RelativeTime time={Date.parse(latest.time)} />
                </div>
              </>
            ) : (
              "No runs yet"
            )}
          </>
        )}
      </div>
      <ChevronRight className="size-4" />
    </Link>
  )
}
export default function PipelineDirectory() {
  const query = useDashboardQuery({ ...pipelineDirectory, staleTime: 15000 })
  const [params, set] = useSearchParams()
  const project = params.get("project") ?? "",
    q = params.get("q") ?? ""
  const items = query.data?.items ?? []
  const rows = items.filter(
    (i) => (!project || project === i.project) && i.dag.toLowerCase().includes(q.trim().toLowerCase()),
  )
  const page = Math.min(Math.max(1, Math.ceil(rows.length / 8)), pageNumber(params.get("page")))
  function change(key: string, value: string) {
    set(filterParams(params, key, value, key === "page" ? [] : ["page"]), { replace: true })
  }
  return (
    <>
      <PageHeading title="Pipelines" demo={false} action={<Refresh updated={query.dataUpdatedAt} />} />
      <div className="flex flex-wrap gap-2">
        <SearchField label="Search pipelines" value={q} onChange={(v) => change("q", v)} />
        <Choice
          searchable
          label="Project"
          options={[["", "All projects"], ...choices([...new Set(items.map((i) => i.project))])]}
          value={project}
          onChange={(v) => change("project", v)}
        />
        {(project || q) && <ClearFilters clear={() => set({})} />}
      </div>
      <QueryFeedback query={query} />
      {!!query.data?.unavailable.length && (
        <p role="status" className="text-sm text-warning">
          Connection unavailable · {query.data.unavailable.join(", ")}
        </p>
      )}
      {query.data && (
        <Card className="min-w-0 gap-0 divide-y overflow-hidden py-0 shadow-none">
          {rows.slice((page - 1) * 8, page * 8).map((item) => (
            <Row key={pipelineLink(item)} item={item} />
          ))}
          {!rows.length && (
            <EmptyState message={items.length ? "No matching pipelines." : "No connected pipelines available."} />
          )}
          {rows.length > 8 && (
            <div className="flex items-center justify-end gap-2 p-3 text-sm">
              <Pagination page={page} more={page * 8 < rows.length} go={(n) => change("page", String(n))} />
            </div>
          )}
        </Card>
      )}
    </>
  )
}
