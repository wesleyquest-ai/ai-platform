import { ViewTabs } from "@/components/common/view-tabs"
import { Tabs, TabsContent, TabsTrigger } from "@/components/ui/tabs"
import { UserGrants, GroupAccess, useGroupAccess } from "./access"
import { ChevronDown, ChevronRight } from "lucide-react"
import { useState } from "react"
import { Link } from "react-router"
import { ConfirmAction } from "@/components/common/confirm-action"
import { Choice, choices, SearchField, ClearFilters } from "@/components/common/filters"
import { EmptyState, QueryFeedback } from "@/components/common/feedback"
import { Input } from "@/components/ui/input"
import { Pagination } from "@/components/common/pagination"
import { Button } from "@/components/ui/button"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { postApi } from "@/lib/api"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { projectsQuery } from "../projects/api"
import { Heading, panel, row, useAdminFilters, useSearchTerm } from "./common"

import { MemberPicker } from "./member-picker"
import { directoryQuery, type Group } from "./directory-query"
const blank: Group = { project: "", name: "", role: "viewer", subjects: [] }

export function Directory() {
  const { q, page, params, go, update, reset } = useAdminFilters()
  const groups = params.get("view") === "groups"
  const project = params.get("project") ?? ""
  const role = groups && params.get("role") === "owner" ? "" : (params.get("role") ?? "")
  const term = useSearchTerm(q)
  const expanded = params.get("expanded")
  const expand = (id?: string) => update("expanded", id ?? "")
  const unassigned = !groups && role === "unassigned"
  const query = useDashboardQuery(
    directoryQuery(
      groups ? "" : term,
      groups ? 1 : page,
      groups || unassigned ? "" : project,
      groups || unassigned ? "" : role,
      groups,
      unassigned,
    ),
  )
  const visible =
    query.data?.groups.filter(
      (g) =>
        (!project || g.project === project) &&
        (!role || g.role === role) &&
        g.name.toLowerCase().includes(q.trim().toLowerCase()),
    ) ?? []
  const projects = useDashboardQuery({ ...projectsQuery, staleTime: 30000, refetchInterval: false })
  const [draft, set] = useState<Group>()
  const [review, confirm] = useState<Group & { remove: boolean }>()
  const focused = draft ?? (groups ? visible.find((g) => g.name === expanded) : undefined)
  const impact = useGroupAccess(focused?.name, focused?.revision)
  const retained = impact.data?.members.filter((m) => m.remaining).length ?? 0
  const client = useQueryClient()
  const change = useMutation({
    mutationFn: (group: Group & { remove: boolean }) =>
      postApi("/admin/groups", group, "Could not update group."),
    onSuccess: () => {
      set(undefined)
      reset({ view: "groups" })
    },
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
  const original = query.data?.groups.find((g) => g.name === review?.name)
  const added = review?.subjects.filter((id) => !original?.subjects.includes(id)).length ?? 0
  const removed = original?.subjects.filter((id) => !review?.subjects.includes(id)).length ?? 0
  return (
    <>
      <Heading title="Users & groups" />
      <Tabs value={groups?"groups":"users"} onValueChange={v=>reset(v==="groups"?{view:v}:{})} className="min-w-0 gap-4">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1"><ViewTabs label="Directory view" value={groups?"groups":"users"}>
          <TabsTrigger disabled={!!draft} value="users">Users</TabsTrigger>
          <TabsTrigger disabled={!!draft} value="groups">Groups</TabsTrigger>
        </ViewTabs></div>
        <Button
          disabled={!!draft || !query.data}
          onClick={() => {
            change.reset()
            set({ ...blank, project })
          }}
        >
          New group
        </Button>
      </div>
      <TabsContent value={groups?"groups":"users"} className="min-w-0 space-y-4">
      {!draft && (
        <div className={row}>
          <SearchField
            label={groups ? "Search groups" : "Search users"}
            value={q}
            onChange={(v) => update("q", v)}
            maxLength={100}
          />
          <Choice
            searchable
            label="Filter project"
            disabled={unassigned}
            value={project}
            onChange={(v) => update("project", v)}
            options={[["", "All projects"], ...choices(projects.data?.items.map((p) => p.id) ?? [])]}
          />
          <Choice
            label="Filter role"
            value={role}
            onChange={(v) => {
              if (v === "unassigned") {
                const next = new URLSearchParams(params)
                next.delete("project")
                next.delete("page")
                next.delete("expanded")
                next.set("role", v)
                reset(Object.fromEntries(next))
              } else update("role", v)
            }}
            options={[
              ["", "All roles"],
              ...(!groups ? [["unassigned", "No project access"] as const] : []),
              ...choices(groups ? ["developer", "viewer"] : ["owner", "developer", "viewer"]),
            ]}
          />
          {(q || role || project) && (
            <ClearFilters
              clear={() => {
                reset(groups ? { view: "groups" } : {})
              }}
            />
          )}
        </div>
      )}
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
            {!draft && groups && (
              <>
                <h2 className="font-semibold">Project groups · {visible.length}</h2>
                {!visible.length && <EmptyState message="No matching groups." />}
                {visible.map((g) => (
                  <div className={row + " border-t py-3"} key={g.name}>
                    <div className="min-w-0 flex-1">
                      <button
                        className="focus-ring flex items-center gap-1 font-semibold hover:underline"
                        aria-expanded={expanded === g.name}
                        onClick={() => expand(expanded === g.name ? undefined : g.name)}
                      >
                        {expanded === g.name ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                        {g.name}
                      </button>
                      <p className="text-muted-foreground">
                        {g.project} · {g.subjects.length} {g.subjects.length === 1 ? "member" : "members"}
                      </p>
                    </div>
                    <span className="rounded-md bg-muted px-2 py-1">{g.role}</span>
                    <Button
                      size="sm"
                      variant="outline"
                      aria-label={"Edit " + g.name}
                      onClick={() => {
                        change.reset()
                        set(g)
                      }}
                    >
                      Edit
                    </Button>
                    {expanded === g.name && <GroupAccess query={impact} revision={g.revision} />}
                  </div>
                ))}
              </>
            )}
            {!draft && !groups && (
              <>
                <h2 className="font-semibold">Users</h2>
                {query.data.users.map((u) => (
                  <div
                    className="grid gap-2 border-t py-3 @2xl/main:grid-cols-[minmax(10rem,1fr)_2fr]"
                    key={u.id}
                  >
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
                        {Object.keys(u.roles).length}{" "}
                        {Object.keys(u.roles).length === 1 ? "project" : "projects"}
                      </div>
                    </div>
                    <div className={row}>
                      {Object.entries(u.roles).map(([p, r]) => (
                        <Link
                          key={p}
                          className="rounded-md bg-muted px-2 py-1 hover:underline"
                          to={"/projects/" + encodeURIComponent(p) + "/members"}
                        >
                          {p} · {r}
                        </Link>
                      ))}
                      {!Object.keys(u.roles).length && (
                        <span className="text-muted-foreground">No project access</span>
                      )}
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
                {!query.data.users.length && <EmptyState message="No matching users." />}
                {(page > 1 || query.data.more) && (
                  <div className={row}>
                    <Pagination page={page} more={query.data.more} go={go} />
                  </div>
                )}
              </>
            )}
            {draft && (
              <form
                className="space-y-3 border-t pt-3"
                onSubmit={(e) => {
                  e.preventDefault()
                  confirm({ ...draft, remove: false })
                }}
              >
                <h2 className="font-semibold">{draft.revision ? "Edit group" : "New group"}</h2>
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
                {draft.revision && <GroupAccess query={impact} revision={draft.revision} />}
                <fieldset className="max-h-56 space-y-1 overflow-auto">
                  <legend>Members · {draft.subjects.length}</legend>
                  <MemberPicker draft={draft} set={set} />
                </fieldset>
                {draft.subjects.length > 500 && <p role="alert">Select up to 500 members.</p>}
                <div className={row}>
                  <Button disabled={!draft.project || change.isPending || draft.subjects.length > 500}>
                    Save group
                  </Button>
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
                      disabled={
                        change.isPending || !!impact.error || impact.data?.revision !== draft.revision
                      }
                      onClick={() => confirm({ ...draft, remove: true })}
                    >
                      Delete group
                    </Button>
                  )}
                </div>
              </form>
            )}
          </section>
        </>
      )}
      {review && (
        <ConfirmAction
          title={review.remove ? "Revoke group access?" : "Apply group access?"}
          destructive={review.remove}
          requiredName={review.remove ? review.name : undefined}
          description={[
            review.name,
            review.project,
            original && original.role !== review.role ? original.role + " to " + review.role : review.role,
            review.remove
              ? (original?.subjects.length ?? 0) - retained + " lose access, " + retained + " retain access"
              : added + " added, " + removed + " removed",
          ].join(" · ")}
          cancel={() => confirm(undefined)}
          confirm={() => {
            change.mutate(review)
            confirm(undefined)
          }}
        />
      )}
      </TabsContent></Tabs>
    </>
  )
}
