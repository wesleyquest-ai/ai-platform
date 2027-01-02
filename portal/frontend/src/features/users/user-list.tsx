import { Fragment } from "react"
import { ChevronDown, ChevronRight, Ellipsis, ArrowUpRight, History, ScrollText } from "lucide-react"
import { Link } from "react-router"
import { EmptyState } from "@/components/common/feedback"
import { RelativeTime } from "@/components/common/refresh"
import { Pagination } from "@/components/common/pagination"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { Account } from "./users-query"
import { row } from "@/components/common/management-layout"

function UserActions({ user }: { user: Account }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={"Actions for " + user.username}>
          <Ellipsis />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem asChild>
          <Link to={"/audit?" + new URLSearchParams({ actor: user.id })}>
            <ScrollText />
            User activity
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link to={"/audit?" + new URLSearchParams({ subject: user.id })}>
            <History />
            Permission history
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function UserList({
  users,
  more,
  page,
  go,
  expanded,
  expand,
  project,
}: {
  users: Account[]
  more: boolean
  page: number
  go: (n: number) => void
  expanded: string | null
  expand: (id?: string) => void
  project: string
}) {
  if (!users.length)
    return page === 1 ? (
      <EmptyState message="No matching users." />
    ) : (
      <div className="flex flex-wrap items-center justify-center gap-2 py-4">
        <span role="status">No users on this page.</span>
        <Button variant="outline" size="sm" onClick={() => go(1)}>
          First page
        </Button>
      </div>
    )
  return (
    <>
      <table className="w-full @2xl/main:table-fixed text-left text-sm">
        <thead className="text-xs text-muted-foreground">
          <tr>
            <th className="pb-3 font-medium">User</th>
            <th className="hidden pb-3 font-medium @2xl/main:table-cell">Projects</th>
            {project && <th className="hidden pb-3 font-medium @2xl/main:table-cell">Project role</th>}
            <th className="w-24 pb-3 font-medium @2xl/main:w-1/4">
              <span className="hidden @2xl/main:inline">Last portal login</span>
              <span className="@2xl/main:hidden">Last login</span>
            </th>
            <th className="w-9">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {users.map((u) => {
            const roles = Object.entries(u.roles).sort(([a], [b]) => a.localeCompare(b))
            const open = expanded === u.id
            const count = roles.length || "No project access"
            return (
              <Fragment key={u.id}>
                <tr className="border-t hover:bg-muted/30">
                  <td className="py-3 pr-2">
                    <button
                      className="focus-ring flex max-w-full items-center gap-1 text-left font-semibold hover:underline"
                      aria-expanded={open}
                      onClick={() => expand(open ? undefined : u.id)}
                    >
                      {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                      {u.username}
                    </button>
                    <div className="text-xs text-muted-foreground @2xl/main:hidden">
                      {roles.length ? roles.length + (roles.length === 1 ? " project" : " projects") : count}
                      {project && " · " + u.roles[project]}
                    </div>
                  </td>
                  <td className="hidden @2xl/main:table-cell">{count}</td>
                  {project && <td className="hidden capitalize @2xl/main:table-cell">{u.roles[project]}</td>}
                  <td>
                    {u.last_login_at ? (
                      <RelativeTime time={Date.parse(u.last_login_at)} />
                    ) : (
                      <span className="text-xs text-muted-foreground">Not recorded</span>
                    )}
                  </td>
                  <td>
                    <UserActions user={u} />
                  </td>
                </tr>
                {open && (
                  <tr>
                    <td colSpan={project ? 5 : 4}>
                      <section className="rounded-lg bg-muted/40 px-4 py-2" aria-label="Project roles">
                        {!roles.length && (
                          <p className="py-2 text-muted-foreground">No assigned project roles.</p>
                        )}
                        {roles.map(([id, role]) => (
                          <div
                            key={id}
                            className="flex items-center justify-between gap-3 border-b py-2 last:border-0"
                          >
                            <Link
                              className="inline-flex min-w-0 items-center gap-1 font-medium text-primary hover:underline"
                              to={
                                "/projects/" +
                                encodeURIComponent(id) +
                                "/members?" +
                                new URLSearchParams({ q: u.username })
                              }
                            >
                              {id}
                              <ArrowUpRight className="size-4 shrink-0" />
                            </Link>
                            <span className="capitalize">{role}</span>
                          </div>
                        ))}
                      </section>
                    </td>
                  </tr>
                )}
              </Fragment>
            )
          })}
        </tbody>
      </table>
      {(page > 1 || more) && (
        <div className={row}>
          <Pagination page={page} more={more} go={go} />
        </div>
      )}
    </>
  )
}
