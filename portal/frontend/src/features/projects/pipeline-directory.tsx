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
import { State, active, type Run } from "./pipelines"
import { pipelineDirectory, pipelineLink, type PipelineItem } from "./pipeline-api"

type Snapshot = { paused: boolean; runs: Run[] }
function Row({ item, snapshot, loading }: { item: PipelineItem; snapshot?: Snapshot | null; loading: boolean }) {
  const latest = snapshot?.runs[0]
  const completed = snapshot?.runs.filter((r) => ["success", "failed"].includes(r.state)) ?? []
  const rate = completed.length
    ? Math.round((100 * completed.filter((r) => r.state === "success").length) / completed.length)
    : null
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
      {snapshot && snapshot.runs.length > 0 && (
        <div className="hidden sm:grid justify-items-end gap-1">
          <div className="flex gap-1" aria-label="Recent runs">
            {snapshot.runs
              .slice()
              .reverse()
              .map((r) => (
                <span
                  key={r.id}
                  title={r.state + " · " + new Date(r.time).toLocaleString()}
                  className={
                    "h-4 w-2 rounded-sm " +
                    (r.state === "success"
                      ? "bg-success"
                      : r.state === "failed"
                        ? "bg-destructive"
                        : active(r.state)
                          ? "bg-processing"
                          : "bg-muted-foreground")
                  }
                />
              ))}
          </div>
          {rate !== null && (
            <span className="text-xs text-muted-foreground">
              {rate}% success · {completed.length} completed
            </span>
          )}
        </div>
      )}
      <div className="text-right">
        {loading ? (
          "Loading…"
        ) : !snapshot ? (
          "Status unavailable"
        ) : (
          <>
            {snapshot.paused && <span className="mr-2 text-muted-foreground">Paused</span>}
            {latest ? (
              <>
                <State state={latest.state} />
                <div>
                  {latest.duration != null && (
                    <span className="text-xs text-muted-foreground">{Math.round(latest.duration)}s · </span>
                  )}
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
  const visible = rows.slice((page - 1) * 8, page * 8)
  const keys = new URLSearchParams()
  for (const i of visible) keys.append("item", i.project + ":" + i.dag)
  const summary = useDashboardQuery({
    ...apiQuery<{ items: (Snapshot | null)[] }>("/pipelines/summary?" + keys),
    enabled: visible.length > 0,
    retry: false,
    staleTime: 5000,
    refetchInterval: (q) =>
      q.state.data?.items.some((s) => s?.runs.some((r) => active(r.state)))
        ? runningRefreshMs
        : dashboardRefreshMs,
  })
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
      {summary.error && <QueryFeedback query={summary} />}
      {!!query.data?.unavailable.length && (
        <p role="status" className="text-sm text-warning">
          Connection unavailable · {query.data.unavailable.join(", ")}
        </p>
      )}
      {query.data && (
        <Card className="min-w-0 gap-0 divide-y overflow-hidden py-0 shadow-none">
          {visible.map((item, index) => (
            <Row
              key={pipelineLink(item)}
              item={item}
              snapshot={summary.data?.items[index]}
              loading={summary.isPending}
            />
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
