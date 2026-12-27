import { useEffect } from "react"
import { useQuery } from "@tanstack/react-query"
import { sessionQuery } from "@/features/auth/api"

type Kind = "pipeline" | "deployment"
export function useRecentResource(kind: Kind, value?: string) {
  const id = useQuery(sessionQuery).data?.user?.id
  const key = id && "portal-recent-" + kind + ":" + id
  useEffect(() => {
    if (key && value) {
      try {
        sessionStorage.setItem(key, value)
      } catch {
        /* History is optional. */
      }
    }
  }, [key, value])
  try {
    return key && sessionStorage.getItem(key)
  } catch {
    return null
  }
}
