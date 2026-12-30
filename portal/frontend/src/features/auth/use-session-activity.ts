import { useEffect } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { attemptKey, sessionQuery } from "./api"

export function useSessionActivity(enabled: boolean) {
  const client = useQueryClient()
  useEffect(() => {
    if (!enabled) return
    // Keep the guard through immediate 401s after a callback, then allow a new SSO flow.
    const stable = window.setTimeout(() => {
      try { sessionStorage.removeItem(attemptKey) } catch { /* Storage may be disabled. */ }
    }, 10_000)
    let next = 0
    const controller = new AbortController()
    const signal = controller.signal
    function notify(event: Event) {
      if (!event.isTrusted || document.hidden || Date.now() < next) return
      next = Date.now() + 60_000
      void fetch("/api/v1/auth/activity", { method: "POST", signal, mode: "same-origin" })
        .then(response => {
          if (response.status === 401 && !signal.aborted) void client.invalidateQueries(sessionQuery)
        })
        .catch(() => { /* An unavailable provider must not sign the user out. */ })
    }
    for (const type of ["keydown", "pointerdown", "wheel", "touchstart"]) {
      window.addEventListener(type, notify, { capture: true, passive: true, signal })
    }
    return () => {
      window.clearTimeout(stable)
      controller.abort()
    }
  }, [client, enabled])
}
