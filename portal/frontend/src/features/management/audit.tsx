import { ChevronRight } from "lucide-react"
import { Link } from "react-router"
import { EmptyState, QueryFeedback } from "@/components/common/feedback"
import { Choice, SearchField, ClearFilters } from "@/components/common/filters"
import { Pagination } from "@/components/common/pagination"
import { apiQuery } from "@/lib/api"
import { dashboardRefreshMs, useDashboardQuery } from "@/lib/dashboard-query"
import { Heading, panel, row, useAdminFilters, useSearchTerm } from "./common"

type Event = {
  id: string
  actor: string
  username: string
  category: string
  action: string
  target: string
  project: string | null
  occurred_at: string
  changes: Record<string, unknown>
}
const categories = ["group", "membership", "project", "workspace", "pipeline", "deployment", "registry"]
function Value({ value }: { value: unknown }) {
  if (value == null) return <>—</>
  if (Array.isArray(value)) return <span>{value.map(String).join(", ") || "None"}</span>
  if (typeof value === "object" && !Object.keys(value).length) return <>—</>
  if (typeof value === "object")
    return (
      <dl className="space-y-1">
        {Object.entries(value).map(([key, v]) => (
          <div key={key}>
            <dt className="text-xs text-muted-foreground">{key === "subjects" ? "Member IDs" : key}</dt>
            <dd>
              <Value value={v} />
            </dd>
          </div>
        ))}
      </dl>
    )
  return <>{String(value)}</>
}
export function Audit() {
  const { params, q, update, page, go, reset } = useAdminFilters()
  const days = params.get("days") ?? ""
  const actor = params.get("actor") ?? ""
  const category = params.get("category") ?? ""
  const filters = new URLSearchParams({ q: useSearchTerm(q), page: String(page), days, category, actor })
  const query = useDashboardQuery({
    ...apiQuery<{ items: Event[]; more: boolean }>("/admin/audit?" + filters),
    refetchInterval: page === 1 ? dashboardRefreshMs : false,
  })
  return (
    <>
      <Heading title="Audit logs" />
      <div className={row}>
        <SearchField
          label="Search audit logs"
          placeholder="User, action, project or target"
          value={q}
          maxLength={100}
          onChange={(v) => update("q", v)}
        />
        <Choice
          label="Event type"
          value={category}
          options={[
            ["", "All types"],
            ...categories.map((v) => [v, v[0].toUpperCase() + v.slice(1)] as const),
          ]}
          onChange={(v) => update("category", v)}
        />
        <Choice
          label="Time range"
          value={days}
          options={[
            ["", "All time"],
            ["1", "Last 24 hours"],
            ["7", "Last 7 days"],
            ["30", "Last 30 days"],
            ["90", "Last 90 days"],
          ]}
          onChange={(v) => update("days", v)}
        />
        {actor && (
          <span className="max-w-full break-all rounded-lg bg-muted px-3 py-2 text-sm">
            Actor · {query.data?.items[0]?.username ?? actor}
          </span>
        )}
        {(q || days || category || actor) && <ClearFilters clear={() => reset()} />}
      </div>
      <QueryFeedback query={query} />
      {query.data && (
        <section className={panel}>
          {!query.data.items.length && <EmptyState message="No matching events." />}
          <div className="divide-y">
            {query.data.items.map((event) => (
              <details key={event.id} className="group">
                <summary className="cursor-pointer list-none rounded-md px-2 py-3 hover:bg-muted/50 group-open:bg-muted/50">
                  <span className="grid items-center gap-2 @3xl/main:grid-cols-[1fr_1.3fr_1fr_auto]">
                    <strong className="capitalize">
                      {event.category} · {event.action}
                    </strong>
                    <span className="min-w-0">
                      {event.target}
                      {event.category === "pipeline" && typeof event.changes.environment === "string" && (
                        <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-xs uppercase">
                          {event.changes.environment}
                        </span>
                      )}
                      {event.project && event.target !== event.project && (
                        <span className="block text-xs text-muted-foreground">{event.project}</span>
                      )}
                    </span>
                    <span>{event.username}</span>
                    <span className="flex items-center gap-2 text-xs text-muted-foreground">
                      <time dateTime={event.occurred_at}>{new Date(event.occurred_at).toLocaleString()}</time>
                      <ChevronRight aria-hidden className="ml-auto size-4 shrink-0 group-open:rotate-90" />
                    </span>
                  </span>
                </summary>
                <div className="space-y-3 p-3">
                  <p className="text-xs text-muted-foreground">Actor · {event.actor}</p>
                  <dl className="grid gap-3 @xl/main:grid-cols-2">
                    {Object.entries(event.changes).map(([key, value]) => (
                      <div key={key} className="min-w-0 rounded-lg border p-3">
                        <dt className="mb-1 font-medium capitalize">{key}</dt>
                        <dd>
                          {key === "operation" && typeof value === "string" ? (
                            <Link
                              className="text-primary underline"
                              to={"/activity?operation=" + encodeURIComponent(value)}
                            >
                              View activity · {value}
                            </Link>
                          ) : (
                            <Value value={value} />
                          )}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>
              </details>
            ))}
          </div>
          {(page > 1 || query.data.more) && (
            <div className={row}>
              <Pagination page={page} more={query.data.more} go={go} />
            </div>
          )}
        </section>
      )}
    </>
  )
}
