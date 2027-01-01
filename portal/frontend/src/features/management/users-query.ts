import { apiQuery } from "@/lib/api"
export type Account = { last_login_at?: string | null; id: string; username: string; roles: Record<string, string> }
export function usersQuery(
  q: string,
  page: number,
  project = "",
  role = "",
  unassigned = false,
  sort = "",
) {
  const key = "/admin/users"
  return apiQuery<{ users: Account[]; more: boolean }>(
    key +
      "?" +
      new URLSearchParams({
        q,
        ...(sort ? {sort} : {}),
        unassigned: String(unassigned),
        page: String(page),
        ...(project ? { project } : {}),
        ...(role ? { role } : {}),
      }),
    [key, q, page, project, role, unassigned, sort],
  )
}
