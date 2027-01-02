import { FilterOptions } from "@/components/common/filter-options"
import { useListFilters } from "@/hooks/use-list-filters"
import { Button } from "@/components/ui/button"
import { UserList } from "./user-list"
import { Choice, choices, SearchField, ClearFilters } from "@/components/common/filters"
import { QueryFeedback, LoadingState } from "@/components/common/feedback"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { projectsQuery } from "../projects/api"
import { Heading, panel, row } from "@/components/common/management-layout"
import { usersQuery } from "./users-query"

export function Users() {
  const { q, term, searching, page, params, go, update, reset } = useListFilters()
  const unassigned = params.get("unassigned") === "true" || params.get("role") === "unassigned"
  const project = unassigned ? "" : params.get("project") ?? ""
  const role = unassigned ? "" : params.get("role") ?? ""
  const sort = params.get("sort") === "recent" ? "recent" : ""

  const expanded = params.get("expanded")
  const expand = (id?: string) => update("expanded", id ?? "")
  const query = useDashboardQuery({
    ...usersQuery(term, page, project, role, unassigned, sort),
    enabled: !searching,
  })
  const projects = useDashboardQuery({ ...projectsQuery, staleTime: 30000, refetchInterval: false })
  return (
    <>
      <Heading title="Users" updated={query.dataUpdatedAt} />
      <div className={row}>
        <SearchField label="Search users" value={q} onChange={(v) => update("q", v)} maxLength={100} />
        <FilterOptions count={[project, role, sort, unassigned].filter(Boolean).length}>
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
            disabled={unassigned}
            value={role}
            onChange={(v) => update("role", v)}
            options={[["", "All roles"], ...choices(["owner", "developer", "viewer"])]}
          />
          <Choice
            label="Sort users"
            value={sort}
            options={[
              ["", "Username"],
              ["recent", "Last login"],
            ]}
            onChange={(v) => update("sort", v)}
          />
          <Button
            variant={unassigned ? "secondary" : "outline"}
            aria-pressed={unassigned}
            onClick={() =>
              reset({ ...(q && { q }), ...(sort && { sort }), ...(!unassigned && { unassigned: "true" }) })
            }
          >
            No project access
          </Button>
        </FilterOptions>
        {(q || role || project || unassigned || sort) && <ClearFilters clear={() => reset()} />}
      </div>
      {searching ? <LoadingState list /> : <QueryFeedback query={query} />}
      <QueryFeedback query={projects} />
      {!searching && query.data && (
        <section className={panel}>
          {query.data.users.length > 0 && (
            <p className="text-xs text-muted-foreground" role="status">
              {page === 1 && !query.data.more
                ? query.data.users.length + (query.data.users.length === 1 ? " user" : " users")
                : `Showing ${(page - 1) * 50 + 1}–${(page - 1) * 50 + query.data.users.length} users`}
            </p>
          )}
          <UserList
            project={project}
            users={query.data.users}
            more={query.data.more}
            page={page}
            go={go}
            expanded={expanded}
            expand={expand}
          />
        </section>
      )}
    </>
  )
}
