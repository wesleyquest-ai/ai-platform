import { useListFilters } from "@/hooks/use-list-filters"
import { EmptyState, QueryFeedback, LoadingState } from "@/components/common/feedback"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { ConfirmAction } from "@/components/common/confirm-action"
import { Choice, SearchField, ClearFilters } from "@/components/common/filters"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Ellipsis, UserPlus, UserMinus, History } from "lucide-react"
import { Link } from "react-router"
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu"
import { Pagination } from "@/components/common/pagination"
import { AddMember } from "./add-member"
import { apiQuery, postApi } from "@/lib/api"

import { RoleSelect, type Role } from "./role-select"
type Member = { id: string; username: string; role: Role }
type Change = {
  action: "add" | "remove" | "update"
  username: string
  member_id?: string
  role?: Role
  previous?: Role
}

export function Members({ id, admin }: { id: string; admin: boolean }) {
  const [review, setReview] = useState<Change>()
  const { term, searching, params, update, page, go, reset, q } = useListFilters(255)

  const role = params.get("role") ?? ""
  const [adding, setAdding] = useState(false)
  const client = useQueryClient()
  const path = "/admin/projects/" + encodeURIComponent(id) + "/members"
  const filters = new URLSearchParams({ first: String((page - 1) * 50), q: term, role })
  const query = useDashboardQuery({...apiQuery<Member[]>(path + "?" + filters, [path, filters.toString()]),enabled: !searching})
  const edit = useMutation({
    retry: false,
    mutationFn: (change: Change) => postApi(path, change, "Unable to update membership."),
    onSuccess: async (_, change) => {
      if (change.action === "add") {
        setAdding(false)
        reset({ q: change.username })
      } else if (page > 1 && query.data?.length === 1 && (change.action === "remove" || role)) go(page - 1)
      await Promise.all(
        ["preferences", "/admin/users", path, "/auth/session"].map((key) =>
          client.invalidateQueries({ queryKey: [key] }),
        ),
      )
    },
  })
  const result = edit.isSuccess ? edit.variables : undefined
  return (
    <Card className="gap-4 p-5 shadow-none">
      {review && (
        <ConfirmAction
          title={review.action === "remove" ? "Remove member" : "Change role"}
          destructive={review.action === "remove"}
          cancel={() => setReview(undefined)}
          confirm={() => {
            setReview(undefined)
            edit.mutate(review)
          }}
          description={
            review.action === "remove"
              ? `Remove ${review.username} from ${id}?`
              : `Change ${review.username} from ${review.previous} to ${review.role} in ${id}?`
          }
        />
      )}

      {adding && (
        <AddMember
          project={id}
          admin={admin}
          pending={edit.isPending}
          error={edit.error?.message}
          close={() => {
            edit.reset()
            setAdding(false)
          }}
          save={(username, role) => edit.mutate({ action: "add", username, role })}
        />
      )}
      <div className="flex flex-wrap gap-2">
        <SearchField label="Search members" value={q} maxLength={255} onChange={(v) => update("q", v)} />
        <Choice
          label="Filter role"
          value={role}
          options={[
            ["", "All roles"],
            ["owner", "Owner"],
            ["developer", "Developer"],
            ["viewer", "Viewer"],
          ]}
          onChange={(v) => update("role", v)}
        />
        {(q || role) && <ClearFilters clear={() => reset()} />}
        <Button
          disabled={edit.isPending}
          onClick={() => {
            edit.reset()
            setAdding(true)
          }}
        >
          <UserPlus />
          Add member
        </Button>
      </div>
      <details className="text-sm text-muted-foreground">
        <summary className="cursor-pointer">About project roles</summary>
        <p className="pt-2">
          Viewers can inspect the project. Developers can also use workspaces. Owners manage developers and
          viewers. Only platform admins can assign owners.
        </p>
      </details>
      {searching ? <LoadingState list /> : <QueryFeedback query={query} />}
      {edit.isError && !adding && (
        <p role="alert" className="text-destructive">
          {edit.error.message}
        </p>
      )}
      {result && (
        <p role="status" className="break-all text-sm">
          {result.action === "remove"
            ? `Removed ${result.username} from ${id}.`
            : result.action === "add"
              ? `Added ${result.username} as ${result.role}.`
              : `Changed ${result.username} from ${result.previous} to ${result.role}.`}
        </p>
      )}
      {!searching && query.data && (
        <>
          {!query.data.length && (
            <EmptyState message={q || role ? "No matching members." : "No members on this page."} />
          )}
          <ul className="divide-y">
            {query.data.slice(0, 50).map((m) => {
              const locked = !admin && m.role === "owner"
              const target = { username: m.username, member_id: m.id, previous: m.role }
              return (
                <li key={m.id} className="flex flex-wrap items-center gap-2 py-3 text-sm">
                  <span className="mr-auto min-w-0 flex-1 break-all font-medium">{m.username}</span>
                  {locked ? (
                    <span className="text-muted-foreground">Owner</span>
                  ) : (
                    <>
                      <RoleSelect
                        role={m.role}
                        label={"Role for " + m.username}
                        admin={admin}
                        disabled={edit.isPending}
                        onChange={(next) => setReview({ ...target, action: "update", role: next })}
                      />
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            disabled={edit.isPending}
                            aria-label={"Actions for " + m.username}
                          >
                            <Ellipsis />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          {admin && (
                            <DropdownMenuItem asChild>
                              <Link to={"/audit?" + new URLSearchParams({ subject: m.id, project: id })}>
                                <History />
                                Permission history
                              </Link>
                            </DropdownMenuItem>
                          )}
                          <DropdownMenuItem
                            variant="destructive"
                            onSelect={() => setReview({ ...target, action: "remove" })}
                          >
                            <UserMinus />
                            Remove member
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </>
                  )}
                </li>
              )
            })}
          </ul>
          {(page > 1 || query.data.length > 50) && (
            <div className="flex items-center gap-3">
              <Pagination page={page} more={query.data.length > 50} go={go} />
            </div>
          )}
        </>
      )}
    </Card>
  )
}
