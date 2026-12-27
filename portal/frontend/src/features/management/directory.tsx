import { useState } from "react"
import { Link } from "react-router"
import { ConfirmAction } from "@/components/common/confirm-action"
import { Choice, choices } from "@/components/common/filters"
import { EmptyState, QueryFeedback } from "@/components/common/feedback"
import { Input } from "@/components/ui/input"
import { Pagination } from "@/components/common/pagination"
import { Button } from "@/components/ui/button"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { apiQuery, postApi } from "@/lib/api"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { projectsQuery } from "../projects/api"
import { Heading, panel, row } from "./common"

type Group = { project: string; name: string; subjects: string[]; role: string; revision?: string }
type Account = { id: string; username: string; roles: Record<string, string> }
const blank: Group = { project: "", name: "", role: "viewer", subjects: [] }

export function Directory() {
  const query = useDashboardQuery(directoryQuery("", 1))
  const projects = useDashboardQuery(projectsQuery)
  const [draft, set] = useState<Group>()
  const [review, confirm] = useState<Group & { remove: boolean }>()
  const client = useQueryClient()
  const change = useMutation({
    mutationFn: (group: Group & { remove: boolean }) => postApi("/admin/groups", group, "Could not update group."),
    onSuccess: () => set(undefined),
    onSettled: (_, __, group) =>
      Promise.all(
        [
          "/admin/directory",
          "/admin/projects/" + group.project + "/members",
          "/auth/session",
          "preferences",
          "/projects",
        ].map((key) => client.invalidateQueries({ queryKey: [key] })),
      ),
  })
  return (
    <>
      <Heading title="Users & groups" />
      <QueryFeedback query={query} />
      <QueryFeedback query={projects} />
      {change.error && (
        <p role="alert" className="text-destructive">
          {change.error.message}
        </p>
      )}
      {change.isSuccess && <p role="status">Saved</p>}
      {query.data && (
        <>
          <section className={panel}>
            <div className={row}>
              <h2 className="mr-auto font-semibold">Project groups</h2>
              <Button disabled={!!draft} onClick={() => set(blank)}>
                New group
              </Button>
            </div>
            {query.data.groups.map((g) => (
              <div className={row} key={g.name}>
                <strong>{g.name}</strong>
                <span className="mr-auto">
                  {g.project} · {g.role} · {g.subjects.length} members
                </span>
                <Button variant="outline" disabled={!!draft} onClick={() => set(g)}>
                  Edit {g.name}
                </Button>
              </div>
            ))}
            {draft && (
              <form
                className="space-y-3 border-t pt-3"
                onSubmit={(e) => {
                  e.preventDefault()
                  confirm({ ...draft, remove: false })
                }}
              >
                <Input
                  required
                  pattern="[a-z][a-z0-9\-]{0,39}"
                  placeholder="Group name"
                  aria-label="Group name"
                  disabled={!!draft.revision}
                  value={draft.name}
                  onChange={(e) => set({ ...draft, name: e.target.value })}
                />
                <div className={row}>
                  <Choice
                    searchable
                    label="Project"
                    value={draft.project}
                    disabled={!!draft.revision}
                    options={choices(projects.data?.items.map((p) => p.id) ?? [])}
                    onChange={(project) => set({ ...draft, project })}
                  />
                  <Choice
                    label="Group role"
                    value={draft.role}
                    options={choices(["viewer", "developer"])}
                    onChange={(role) => set({ ...draft, role })}
                  />
                </div>
                <fieldset className="max-h-56 space-y-1 overflow-auto">
                  <legend>Members · {draft.subjects.length}</legend>
                  <Accounts draft={draft} set={set} />
                </fieldset>
                <div className={row}>
                  <Button disabled={!draft.project || change.isPending}>Save group</Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={change.isPending}
                    onClick={() => set(undefined)}
                  >
                    Cancel
                  </Button>
                  {draft.revision && (
                    <Button
                      type="button"
                      variant="destructive"
                      disabled={change.isPending}
                      onClick={() => confirm({ ...draft, remove: true })}
                    >
                      Delete group
                    </Button>
                  )}
                </div>
              </form>
            )}
          </section>
          <section className={panel}>
            <h2 className="font-semibold">Users</h2>
            <Accounts />
          </section>
        </>
      )}
      {review && (
        <ConfirmAction
          title={review.remove ? "Revoke group access?" : "Apply group access?"}
          destructive={review.remove}
          description={[review.name, review.project, review.role, review.subjects.length + " members"].join(" · ")}
          cancel={() => confirm(undefined)}
          confirm={() => {
            change.mutate(review)
            confirm(undefined)
          }}
        />
      )}
    </>
  )
}

function directoryQuery(q: string, page: number) {
  const key = "/admin/directory"
  return apiQuery<{ users: Account[]; groups: Group[]; more: boolean }>(
    key + "?" + new URLSearchParams({ q, page: String(page) }),
    [key, q, page],
  )
}

function Accounts({ draft, set }: { draft?: Group; set?: (g: Group) => void }) {
  const [q, search] = useState("")
  const [page, go] = useState(1)
  const query = useDashboardQuery(directoryQuery(q.trim(), page))
  const label = draft ? "Find members" : "Search users"
  return (
    <>
      <Input
        aria-label={label}
        placeholder={label}
        maxLength={100}
        value={q}
        onChange={(event) => {
          search(event.target.value)
          go(1)
        }}
      />
      {(page > 1 || query.data?.more) && (
        <div className={row}>
          <Pagination page={page} more={query.data?.more} go={go} />
        </div>
      )}
      <QueryFeedback query={query} />
      {query.data?.users.map((u) =>
        draft && set ? (
          <label key={u.id} className={row}>
            <input
              type="checkbox"
              checked={draft.subjects.includes(u.id)}
              onChange={(e) =>
                set({
                  ...draft,
                  subjects: e.target.checked
                    ? [...draft.subjects, u.id]
                    : draft.subjects.filter((id) => id !== u.id),
                })
              }
            />
            {u.username}
          </label>
        ) : (
          <div className={row} key={u.id}>
            <strong>{u.username}</strong>
            {Object.entries(u.roles).map(([p, r]) => (
              <Link key={p} className="underline" to={"/projects/" + p + "/members"}>
                {p} · {r}
              </Link>
            ))}
          </div>
        ),
      )}
      {query.data?.users.length === 0 && <EmptyState message="No matching users." />}
    </>
  )
}
