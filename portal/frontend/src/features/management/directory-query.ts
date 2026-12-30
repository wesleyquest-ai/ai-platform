import { apiQuery } from "@/lib/api"
export type Group = { project: string; name: string; subjects: string[]; role: string; revision?: string }
export type Account = { last_login_at?: string | null; id: string; username: string; roles: Record<string, string> }
export function directoryQuery(
  q: string,
  page: number,
  project = "",
  role = "",
  groups = false,
  unassigned = false,
) {
  const key = "/admin/directory"
  return apiQuery<{ has_groups?: boolean; users: Account[]; groups: Group[]; more: boolean }>(
    key +
      "?" +
      new URLSearchParams({
        q,
        include_groups: String(groups),
        unassigned: String(unassigned),
        page: String(page),
        ...(project ? { project } : {}),
        ...(role ? { role } : {}),
      }),
    [key, q, page, project, role, groups, unassigned],
  )
}
