import type { Account } from "./directory-query"
import { UserGrants } from "./access"
import { ChevronDown, ChevronRight } from "lucide-react"
import { Link } from "react-router"
import { EmptyState } from "@/components/common/feedback"
import { Pagination } from "@/components/common/pagination"
import { row } from "./common"

export function UserList({
  users,
  more,
  page,
  go,
  expanded,
  expand,
}: {
  users: Account[]
  more: boolean
  page: number
  go: (n: number) => void
  expanded: string | null
  expand: (id?: string) => void
}) {
  return (
    <>
      <div className="hidden grid-cols-[minmax(10rem,1fr)_2fr] gap-2 text-xs font-medium text-muted-foreground @2xl/main:grid">
        <span>User</span>
        <span>Last portal login</span>
      </div>
      {users.map((u) => (
        <div className="grid gap-2 border-t py-3 @2xl/main:grid-cols-[minmax(10rem,1fr)_2fr]" key={u.id}>
          <div>
            <button
              className="focus-ring flex items-center gap-1 font-semibold hover:underline"
              aria-expanded={expanded === u.id}
              onClick={() => expand(expanded === u.id ? undefined : u.id)}
            >
              {expanded === u.id ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
              {u.username}
            </button>
            <div className="text-xs text-muted-foreground">
              {Object.keys(u.roles).length
                ? Object.keys(u.roles).length + (Object.keys(u.roles).length === 1 ? " project" : " projects")
                : "No project access"}
            </div>
          </div>
          <div className={row}>
            <span className="text-muted-foreground">
              <span className="@2xl/main:hidden">Last login · </span>
              {u.last_login_at ? (
                <time dateTime={u.last_login_at}>{new Date(u.last_login_at).toLocaleString()}</time>
              ) : (
                "Not recorded"
              )}
            </span>
            <Link
              aria-label={"Audit logs for " + u.username}
              className="ml-auto text-primary hover:underline"
              to={"/audit?" + new URLSearchParams({ actor: u.id })}
            >
              Audit logs
            </Link>
          </div>
          {expanded === u.id && <UserGrants id={u.id} />}
        </div>
      ))}
      {!users.length && <EmptyState message="No matching users." />}
      {(page > 1 || more) && (
        <div className={row}>
          <Pagination page={page} more={more} go={go} />
        </div>
      )}
    </>
  )
}
