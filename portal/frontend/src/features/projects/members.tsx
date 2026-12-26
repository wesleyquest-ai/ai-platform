import { ConfirmAction } from "@/components/common/confirm-action"
import { Choice } from "@/components/common/filters"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { ErrorState, LoadingState } from "@/components/common/feedback"
import { Button } from "@/components/ui/button"
import { Card, CardTitle, CardDescription } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { apiQuery } from "@/lib/api"

type Role = "viewer" | "developer" | "owner"
type Member = { id: string; username: string; role: Role }
type Change = { action: "add" | "remove" | "update"; username: string; member_id?: string; role?: Role; previous?: Role }

function RoleSelect({ role, label, admin, disabled, onChange }: {
  role: Role; label: string; admin: boolean; disabled: boolean; onChange: (role: Role) => void
}) {
  return <Choice label={label} value={role} disabled={disabled} onChange={v=>onChange(v as Role)}
    options={[["viewer","Viewer"],["developer","Developer"],...((admin || role==="owner")?[["owner","Owner"] as const]:[])]}/>
}

export function Members({ id, admin }: { id: string; admin: boolean }) {
  const [review,setReview] = useState<Change>()
  const [first, setFirst] = useState(0)
  const [username, setUsername] = useState("")
  const [role, setRole] = useState<Role>("viewer")
  const client = useQueryClient()
  const path = `/admin/projects/${encodeURIComponent(id)}/members`
  const query = useQuery({ ...apiQuery<Member[]>(path + "?first=" + first), queryKey: [path, String(first)] })
  const edit = useMutation({
    retry: false,
    mutationFn: async (change: Change) => {
      const response = await fetch("/api/v1" + path, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change),
      })
      if (!response.ok) {
        const body = await response.json().catch(() => null)
        throw new Error(typeof body?.detail === "string" ? body.detail : "Unable to update membership.")
      }
    },
    onSuccess: async (_, change) => {
      void client.invalidateQueries({queryKey:["preferences"]})
      if (change.action === "add") {
        setUsername("")
        setRole("viewer")
        setFirst(0)
      }
      if (change.action === "remove" && query.data?.length === 1) setFirst(Math.max(0, first - 50))
      await client.invalidateQueries({queryKey:[path]})
    },
  })
  return <Card className="gap-4 p-5 shadow-none">
    {review && <ConfirmAction title={review.action==="remove"?"Remove member":"Change role"}
      destructive={review.action==="remove"} cancel={()=>setReview(undefined)} confirm={()=>edit.mutate(review)}
      description={review.action==="remove"?`Remove ${review.username} from ${id}?`:`Change ${review.username} from ${review.previous} to ${review.role} in ${id}?`}/>}
    <CardTitle>Project members</CardTitle>
    <CardDescription>Viewers can inspect the project. Developers also get the workspace link.
      Owners can manage developers and viewers. Only platform admins assign owners.</CardDescription>
    {query.isPending && <LoadingState />}
    {query.isError ? <ErrorState error={query.error} retry={() => void query.refetch()} /> : query.data && <>
      <p className="text-sm text-muted-foreground">New users must sign in to the portal once before you add them.</p>
      <form className="flex flex-wrap gap-2" onSubmit={event => {
        event.preventDefault()
        if (!edit.isPending && username.trim()) edit.mutate({action:"add", username:username.trim(), role})
      }}>
        <Input className="max-w-sm" aria-label="Portal username" placeholder="Exact username"
          required maxLength={255} value={username} disabled={edit.isPending} onChange={e => setUsername(e.target.value)} />
        <RoleSelect label="New member role" role={role} onChange={setRole} admin={admin} disabled={edit.isPending} />
        <Button disabled={!username.trim() || edit.isPending || (!admin && role === "owner")}>Add member</Button>
      </form>
      {edit.isError && <p role="alert" className="text-destructive">{edit.error.message}</p>}
      {edit.isSuccess && <p role="status">Membership updated.</p>}
      {!query.data.length && <p>No members on this page.</p>}
      <ul className="divide-y">{query.data.slice(0,50).map(m => {
        const disabled = edit.isPending || (!admin && m.role === "owner")
        const target = { username:m.username, member_id:m.id, previous:m.role }
        return <li className="flex flex-wrap items-center gap-2 py-3" key={m.id}>
          <span className="mr-auto break-all">{m.username}</span>
          <RoleSelect role={m.role} label={`Role for ${m.username}`} admin={admin} disabled={disabled}
            onChange={next => {
              setReview({...target, action:"update", role:next})
            }} />
          <Button disabled={disabled} variant="outline" onClick={() => {
            setReview({...target, action:"remove"})
          }}>Remove</Button>
        </li>
      })}</ul>
      {(first > 0 || query.data.length > 50) && <div className="flex gap-2">
        <Button disabled={!first || edit.isPending} onClick={() => setFirst(first-50)}>Previous</Button>
        <Button disabled={query.data.length <= 50 || edit.isPending} onClick={() => setFirst(first+50)}>Next</Button>
      </div>}
    </>}
  </Card>
}
