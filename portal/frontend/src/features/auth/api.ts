import { apiQuery, postApi } from "@/lib/api"

export type PortalUser = {
  id: string
  name: string
  admin: boolean
  projects: string[]
  roles: Record<string, "owner" | "developer" | "viewer">
}

type Session =
  | { status: "disabled" | "signed_out"; logged_out?: boolean; user: null }
  | { status: "authenticated"; user: PortalUser }

export const attemptKey = "portal-login-attempt"

export const sessionQuery = apiQuery<Session>("/auth/session")

export async function signOut() {
  const response = await postApi("/auth/logout", undefined, "Unable to sign out. Please try again.")
  const { logout_url } = await response.json() as { logout_url: string }
  window.location.assign(logout_url)
}
