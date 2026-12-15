import { useEffect, useRef } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Star } from "lucide-react"
import { Button } from "@/components/ui/button"
import { apiQuery } from "@/lib/api"
import { sessionQuery, type PortalUser } from "../auth/api"

export type ProjectInfo = {
  favorite: boolean
  description: string
  members: number
  visited_at: string | null
  created_at: string | null
  updated_at: string | null
}
export function roleFor(user: PortalUser | null | undefined, id: string) {
  return user?.roles[id] ?? (user?.admin ? "Platform admin" : "—")
}

export function usePreferences(enabled = true) {
  const user = useQuery(sessionQuery).data?.user
  return useQuery({
    ...apiQuery<Record<string, ProjectInfo>>("/me/projects"),
    queryKey: ["preferences", user?.id ?? ""],
    enabled: enabled && !!user,
    staleTime: 15000,
    refetchInterval: 30000,
    retry: false,
  })
}

async function save(id: string, action: string) {
  const result = await fetch("/api/v1/me/projects/" + encodeURIComponent(id), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action }),
  })
  if (!result.ok) throw new Error("Could not save preference.")
}

export function useVisit(id: string, user?: PortalUser | null) {
  const client = useQueryClient()
  const last = useRef("")
  useEffect(() => {
    if (!user || last.current === user.id + "/" + id) return
    last.current = user.id + "/" + id
    void save(id, "visit")
      .then(() => client.invalidateQueries({ queryKey: ["preferences", user.id] }))
      .catch(() => {
        last.current = ""
      })
  }, [id, user, client])
}

export function Favorite({ id, info }: { id: string; info?: ProjectInfo }) {
  const client = useQueryClient()
  const edit = useMutation({
    mutationFn: () => save(id, info?.favorite ? "unfavorite" : "favorite"),
    onSuccess: () => client.invalidateQueries({ queryKey: ["preferences"] }),
    retry: false,
  })
  if (!info) return null
  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        aria-pressed={info.favorite}
        aria-label={"Favorite " + id}
        disabled={edit.isPending}
        onClick={() => edit.mutate()}
        className="size-7 shrink-0"
      >
        <Star className={info.favorite ? "fill-amber-400 text-amber-500" : "text-muted-foreground"} />
      </Button>
      {edit.error && (
        <span className="text-xs text-destructive" role="alert">
          {edit.error.message}
        </span>
      )}
    </>
  )
}
