import { Link } from "react-router"
import { QueryFeedback, EmptyState } from "@/components/common/feedback"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { apiQuery } from "@/lib/api"

type Grant = { project: string; role: string; direct?: string; groups: { name: string; role: string }[] }
type Profile = { username: string; last_login_at?: string; projects: Grant[] }
type Member = { username: string; subject: string; remaining?: string }

export function UserGrants({ id }: { id: string }) {
  const query = useDashboardQuery({
    ...apiQuery<Profile>("/admin/directory/access?" + new URLSearchParams({ subject: id }), [
      "/admin/directory",
      "access",
      id,
    ]),
    staleTime: 15000,
    retry: false,
  })
  return (
    <section
      className="col-span-full min-w-0 space-y-3 rounded-lg bg-muted/40 p-4"
      aria-label="Effective permissions"
    >
      <QueryFeedback query={query} />
      {query.data && (
        <>
          <p className="text-xs text-muted-foreground">
            Last portal login ·{" "}
            {query.data.last_login_at ? new Date(query.data.last_login_at).toLocaleString() : "Not recorded"}
          </p>
          {query.data.projects.length === 0 && <EmptyState message="No assigned project roles." />}
          {query.data.projects.map((g) => (
            <div key={g.project} className="grid gap-2 border-t pt-3 @2xl/main:grid-cols-[1fr_1fr_2fr]">
              <Link
                className="font-medium text-primary hover:underline"
                to={"/projects/" + encodeURIComponent(g.project) + "/members"}
              >
                {g.project}
              </Link>
              <span>
                Effective · <strong>{g.role}</strong>
              </span>
              <ul>
                {g.direct && <li>Direct · {g.direct}</li>}
                {g.groups.map((group) => (
                  <li key={group.name}>
                    <Link
                      className="hover:underline"
                      to={
                        "/directory?" +
                        new URLSearchParams({ view: "groups", q: group.name, project: g.project })
                      }
                    >
                      Group · {group.name} · {group.role}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </>
      )}
    </section>
  )
}

export function useGroupAccess(name?: string, revision?: string) {
  return useDashboardQuery({
    ...apiQuery<{ revision: string; members: Member[] }>(
      "/admin/groups/" + encodeURIComponent(name ?? "") + "/access",
      ["/admin/directory", "group", name, revision],
    ),
    enabled: !!name && !!revision,
    retry: false,
    staleTime: 15000,
  })
}

export function GroupAccess({
  query,
  revision,
}: {
  query: ReturnType<typeof useGroupAccess>
  revision?: string
}) {
  const members = query.data?.members
  return (
    <section className="w-full min-w-0 space-y-2 rounded-lg bg-muted/40 p-3" aria-label="Group access">
      <QueryFeedback query={query} />
      {members && query.data?.revision !== revision ? (
        <p role="alert">Group changed. Refresh before editing.</p>
      ) : (
        members && (
          <>
            <h3 className="font-medium">Access after removing this group</h3>
            <p>
              {members.filter((m) => !!m.remaining).length} retain access ·{" "}
              {members.filter((m) => !m.remaining).length} lose project access
            </p>
            <div className="max-h-48 divide-y overflow-auto">
              {members.map((m) => (
                <div key={m.subject} className="flex flex-wrap justify-between gap-2 py-1.5">
                  <span>{m.username}</span>
                  <span className={m.remaining ? "text-muted-foreground" : "text-warning"}>
                    {m.remaining ?? "No remaining role"}
                  </span>
                </div>
              ))}
            </div>
          </>
        )
      )}
    </section>
  )
}
