import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Navigate, useSearchParams } from "react-router"
import { X, Search } from "lucide-react"
import { sessionQuery } from "../auth/api"
import { PageHeading } from "@/components/common/page-heading"
import { Refresh } from "@/components/common/refresh"
import { ErrorState, LoadingState } from "@/components/common/feedback"
import { StatusBadge } from "@/components/common/status-badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { operations, elapsed } from "@/components/operations/api"
import { OperationSheet } from "@/components/operations/operation-sheet"
import { OperationPanel } from "@/components/operations/operation-panel"
import { useMediaQuery } from "@/hooks/use-mobile"

export function Activity() {
  const session = useQuery(sessionQuery)
  if (session.isPending) return <LoadingState />
  return session.data?.user?.admin ? <History /> : <Navigate replace to="/" />
}

const statuses = [
  ["All", "total"],
  ["Running", "running"],
  ["Succeeded", "succeeded"],
  ["Failed", "failed"],
] as const
const columns =
  "grid grid-cols-[minmax(0,1fr)_7rem] @sm/list:grid-cols-[minmax(0,1fr)_7rem_5rem] @3xl/list:grid-cols-[minmax(0,1.3fr)_7rem_minmax(0,1fr)_10rem_5rem] items-center gap-2 px-4"
const selectStyle = "h-9 rounded-md border bg-background px-3 text-sm"
function History() {
  const client = useQueryClient()
  const [url, setParams] = useSearchParams()
  const id = url.get("operation")
  const inline = useMediaQuery("(min-width: 1100px)")
  const page = Math.min(100000, Math.max(1, Math.floor(Number(url.get("page"))) || 1))
  const q = (url.get("q") ?? "").slice(0, 100)
  const status = statuses.find(([s]) => s === url.get("status"))?.[0] ?? "All"
  const kind = url.get("kind") ?? ""
  const hours = url.get("hours") ?? ""
  const project = url.get("project")
  const params = new URLSearchParams({ q, page: String(page) })
  if (status !== "All") params.set("status", status)
  if (project) params.set("project", project)
  if (kind) params.set("kind", kind)
  if (hours) params.set("hours", hours)
  const query = useQuery(operations(params.toString()))
  function change(key: string, value: string) {
    const next = new URLSearchParams(url)
    if (value) next.set(key, value)
    else next.delete(key)
    if (key !== "operation") {
      next.delete("operation")
      if (key !== "page") next.delete("page")
    }
    setParams(next, { replace: key !== "operation" || !!id })
  }
  const counts = query.data?.counts
  return (
    <>
      <PageHeading
        title="Activity"
        description="Project changes and cluster verification"
        demo={false}
        action={
          <Refresh
            updated={query.dataUpdatedAt}
            busy={query.isFetching}
            refresh={() => void client.invalidateQueries({ queryKey: ["operations"] })}
          />
        }
      />
      <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by status">
        {statuses.map(([s, key]) => (
          <Button
            key={s}
            variant={status === s ? "default" : "outline"}
            aria-pressed={status === s}
            onClick={() => change("status", s === "All" ? "" : s)}
          >
            {s}
            <span className="rounded-md bg-current/10 px-1.5 text-xs tabular-nums">
              {counts?.[key] ?? "–"}
            </span>
          </Button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-48 flex-1 sm:max-w-sm">
          <Search size={15} className="absolute top-2.5 left-3 text-muted-foreground" />
          <Input
            className="bg-card pl-9"
            type="search"
            aria-label="Search activity"
            value={q}
            maxLength={100}
            placeholder="Search project, requester or action"
            onChange={(e) => change("q", e.target.value)}
          />
        </div>
        <select
          className={selectStyle}
          aria-label="Operation type"
          value={kind}
          onChange={(e) => change("kind", e.target.value)}
        >
          <option value="">All types</option>
          <option value="create">Create</option>
          <option value="update">Update</option>
          <option value="delete">Delete</option>
        </select>
        <select
          className={selectStyle}
          aria-label="Start time"
          value={hours}
          onChange={(e) => change("hours", e.target.value)}
        >
          <option value="">All time</option>
          <option value="24">Last 24 hours</option>
          <option value="168">Last 7 days</option>
          <option value="720">Last 30 days</option>
        </select>
        {project && (
          <Button variant="secondary" onClick={() => change("project", "")}>
            {project}
            <X />
          </Button>
        )}
      </div>
      <div
        className={
          "grid min-w-0 gap-4 " +
          (inline && id
            ? "min-h-[26rem] flex-1 grid-rows-[minmax(0,1fr)] grid-cols-[minmax(0,1fr)_minmax(24rem,42%)] [contain:size]"
            : "grid-cols-1")
        }
      >
        <section
          className="@container/list flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border bg-card text-sm"
          aria-label="Operations"
        >
          <div className={columns + " border-b bg-muted/40 py-3 text-xs font-medium text-muted-foreground"}>
            <span>Operation</span>
            <span>Status</span>
            <span className="hidden @3xl/list:block">Requested by</span>
            <span className="hidden @3xl/list:block">Started</span>
            <span className="hidden text-right @sm/list:block">Duration</span>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            {query.isPending && <LoadingState />}
            {query.isError && <ErrorState error={query.error} retry={() => void query.refetch()} />}
            {query.data?.items.length === 0 && <p className="p-6">No matching operations.</p>}
            {query.data?.items.map((o) => {
              const duration = elapsed(
                o.started_at,
                o.status === "Running" ? query.dataUpdatedAt : o.updated_at,
              )
              const start = new Date(o.started_at).toLocaleString("en", {
                month: "short",
                day: "numeric",
                hour: "2-digit",
                minute: "2-digit",
              })
              return (
                <button
                  key={o.id}
                  aria-pressed={o.id === id}
                  aria-label={o.kind + " " + o.project + " · " + o.status + " · " + start}
                  className={
                    columns +
                    " w-full border-b py-3 text-left hover:bg-muted/50 focus-visible:outline-offset-[-3px] aria-pressed:bg-primary/10 aria-pressed:shadow-[inset_3px_0_var(--primary)]"
                  }
                  onClick={() => change("operation", o.id)}
                >
                  <span className="min-w-0">
                    <span className="block break-all font-medium first-letter:uppercase">
                      {o.kind} {o.project}
                    </span>
                    <span className="block break-all text-xs text-muted-foreground @3xl/list:hidden">
                      {o.username} · {start}
                    </span>
                  </span>
                  <span>
                    <StatusBadge status={o.status} />
                    <span className="mt-1 block text-xs text-muted-foreground @sm/list:hidden">
                      {duration}
                    </span>
                  </span>
                  <span className="hidden break-all @3xl/list:block">{o.username}</span>
                  <time
                    className="hidden text-muted-foreground @3xl/list:block"
                    title={new Date(o.started_at).toLocaleString()}
                  >
                    {start}
                  </time>
                  <span className="hidden text-right tabular-nums @sm/list:block">{duration}</span>
                </button>
              )
            })}
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-3 border-t p-4">
            <Button
              variant="outline"
              size="sm"
              disabled={page === 1}
              onClick={() => change("page", String(page - 1))}
            >
              Previous
            </Button>
            Page {page}
            <Button
              variant="outline"
              size="sm"
              disabled={!query.data?.more}
              onClick={() => change("page", String(page + 1))}
            >
              Next
            </Button>
          </div>
        </section>
        {inline && id && (
          <aside
            aria-label="Operation details"
            className="relative min-h-0 min-w-0 overflow-hidden rounded-xl border bg-card p-5"
          >
            <Button
              className="absolute top-3 right-3"
              size="icon"
              variant="ghost"
              aria-label="Close operation"
              onClick={() => change("operation", "")}
            >
              <X />
            </Button>
            <OperationPanel id={id} />
          </aside>
        )}
        {!inline && <OperationSheet />}
      </div>
    </>
  )
}
