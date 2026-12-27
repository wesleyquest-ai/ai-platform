import { useDashboardQuery } from "@/lib/dashboard-query"
import { useEffect, useRef } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Star } from "lucide-react"
import { Button } from "@/components/ui/button"
import { apiQuery, postApi } from "@/lib/api"
import { sessionQuery, type PortalUser } from "../auth/api"

export type ProjectInfo = {
  favorite: boolean
  description: string
  members: number
  visited_at: string | null
  created_at: string | null
  updated_at: string | null
}
export function projectOrder(data?:Record<string,ProjectInfo>) {
  return (a:{id:string;name:string}, b:{id:string;name:string})=>
    Number(!!data?.[b.id]?.favorite)-Number(!!data?.[a.id]?.favorite) ||
    (data?.[b.id]?.visited_at??"").localeCompare(data?.[a.id]?.visited_at??"") ||
    a.name.localeCompare(b.name)
}

export function roleFor(user: PortalUser | null | undefined, id: string) {
  return user?.roles[id] ?? (user?.admin ? "Platform admin" : "—")
}

export function usePreferences(enabled = true) {
  const user = useQuery(sessionQuery).data?.user
  return useDashboardQuery({
    ...apiQuery<Record<string, ProjectInfo>>("/me/projects"),
    queryKey: ["preferences", user?.id ?? ""],
    enabled: enabled && !!user,
    staleTime: 15000,
    retry: false,
  })
}

async function save(id: string, action: string) {
  await postApi("/me/projects/" + encodeURIComponent(id), { action }, "Could not save preference.")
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
        <Star className={info.favorite ? "fill-favorite text-favorite" : "text-muted-foreground"} />
      </Button>
      {edit.error && (
        <span className="text-xs text-destructive" role="alert">
          {edit.error.message}
        </span>
      )}
    </>
  )
}
