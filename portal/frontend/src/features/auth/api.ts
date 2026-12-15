import { apiQuery } from "@/lib/api"

export type PortalUser = {
  id: string
  name: string
  admin: boolean
  projects: string[]
  roles: Record<string, "owner" | "developer" | "viewer">
}

type Session =
  | { status: "disabled" | "signed_out"; user: null }
  | { status: "authenticated"; user: PortalUser }

export const sessionQuery = apiQuery<Session>("/auth/session")

export async function signOut() {
  const response = await fetch("/api/v1/auth/logout", { method: "POST" })
  if (!response.ok) throw new Error("Unable to sign out. Please try again.")
  const { logout_url } = await response.json() as { logout_url: string }
  window.location.assign(logout_url)
}
