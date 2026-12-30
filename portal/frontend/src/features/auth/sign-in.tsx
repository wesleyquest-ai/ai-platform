import { useEffect, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { attemptKey, sessionQuery } from "./api"
import { Layers3 } from "lucide-react"
import { useLocation } from "react-router"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"


function recentlyAttempted() {
  try {
    return Date.now() - Number(sessionStorage.getItem(attemptKey)) < 300_000
  } catch {
    return true
  }
}

export function SignIn({ loggedOut = false }: { loggedOut?: boolean }) {
  const client = useQueryClient()
  const { pathname, search, hash } = useLocation()
  const params = new URLSearchParams(search)
  const auth = params.get("auth")
  const failed = auth === "failed" || auth === "unavailable"
  const target = failed ? params.get("returnTo") || "/" : pathname + search + hash
  const login = "/api/v1/auth/login?" + new URLSearchParams({ returnTo: target })
  const [blocked, setBlocked] = useState(recentlyAttempted)
  const automatic = !loggedOut && !failed && !blocked

  useEffect(() => {
    client.removeQueries({ predicate: query => query.queryKey[0] !== sessionQuery.queryKey[0] })
    if (!automatic) return
    function start() {
      window.clearTimeout(timer)
      if (document.hidden) return
      document.removeEventListener("visibilitychange", start)
      try {
        sessionStorage.setItem(attemptKey, String(Date.now()))
      } catch {
        setBlocked(true)
        return
      }
      window.location.replace(login + "&auto=1")
    }
    // Defer until the mount is committed, including under React StrictMode.
    const timer = window.setTimeout(start, 0)
    document.addEventListener("visibilitychange", start)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener("visibilitychange", start)
    }
  }, [automatic, client, login])

  return (
    <main className="grid min-h-screen place-items-center p-4">
      <Card className="w-full max-w-sm shadow-none">
        <CardHeader>
          <span className="mb-2 grid size-10 place-items-center rounded-lg bg-primary text-primary-foreground">
            <Layers3 className="size-5" aria-hidden="true" />
          </span>
          <CardTitle>AI Platform</CardTitle>
          <CardDescription>
            {automatic ? "Connecting to Keycloak…" : loggedOut && !failed
              ? "You’ve signed out of the portal." : "Sign in to continue."}
          </CardDescription>
        </CardHeader>
        {!automatic && <CardContent className="space-y-3">
          {(failed || (blocked && !loggedOut)) && <p role="alert" className="text-sm text-destructive">
            {auth === "unavailable" ? "The sign-in service is temporarily unavailable."
              : "Sign-in could not be completed. Please try again."}
          </p>}
          <Button asChild className="w-full"><a href={login}>Sign in</a></Button>
        </CardContent>}
      </Card>
    </main>
  )
}
