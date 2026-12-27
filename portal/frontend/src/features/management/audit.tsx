import { useState } from "react"
import { Link } from "react-router"
import { EmptyState, QueryFeedback } from "@/components/common/feedback"
import { Input } from "@/components/ui/input"
import { Pagination } from "@/components/common/pagination"
import { Button } from "@/components/ui/button"
import { apiQuery } from "@/lib/api"
import { dashboardRefreshMs, useDashboardQuery } from "@/lib/dashboard-query"
import { Heading, panel, row } from "./common"

type Event = {
  id: string
  actor: string
  username: string
  category: string
  action: string
  target: string
  project: string
  occurred_at: string
  changes: Record<string, unknown>
}
export function Audit() {
  const [page, setPage] = useState(1)
  const [q, search] = useState("")
  const query = useDashboardQuery({
    ...apiQuery<{ items: Event[]; more: boolean }>("/admin/audit?page=" + page + "&q=" + encodeURIComponent(q)),
    refetchInterval: page === 1 ? dashboardRefreshMs : false,
  })
  return (
    <>
      <Heading title="Audit logs" />
      <form
        className={row}
        onSubmit={(e) => {
          e.preventDefault()
          setPage(1)
          search(String(new FormData(e.currentTarget).get("q")).trim())
        }}
      >
        <Input
          className="min-w-40 flex-1"
          name="q"
          aria-label="Search audit logs"
          placeholder="User, action, project or target"
          maxLength={100}
        />
        <Button>Search</Button>
      </form>
      <QueryFeedback query={query} />
      {query.data && (
        <section className={panel}>
          {!query.data.items.length && <EmptyState message="No matching events." />}
          {query.data.items.map((event) => (
            <details key={event.id} className="border-b pb-3">
              <summary className="cursor-pointer">
                <strong>
                  {event.category} · {event.action}
                </strong>{" "}
                {event.target}
                <span className="block text-muted-foreground">
                  {[event.username, event.project, new Date(event.occurred_at).toLocaleString()]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </summary>
              <p>Actor · {event.actor}</p>
              {Object.entries(event.changes).map(([key, value]) => (
                <p key={key}>
                  {key} ·{" "}
                  {key === "operation" && typeof value === "string" ? (
                    <Link className="underline" to={"/activity?operation=" + value}>
                      {value}
                    </Link>
                  ) : (
                    JSON.stringify(value)
                  )}
                </p>
              ))}
            </details>
          ))}
          <div className={row}>
            <Pagination page={page} more={query.data.more} go={setPage} />
          </div>
        </section>
      )}
    </>
  )
}
