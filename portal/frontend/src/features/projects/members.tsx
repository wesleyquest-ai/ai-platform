import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { ErrorState, LoadingState } from "@/components/common/feedback"
import { Button } from "@/components/ui/button"
import { Card, CardTitle, CardDescription } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { ApiError, apiQuery } from "@/lib/api"

type Member = { id: string; username: string }
type Change = { action: "add" | "remove"; username: string; member_id?: string }

export function Members({ id }: { id: string }) {
  const [first, setFirst] = useState(0)
  const [username, setUsername] = useState("")
  const client = useQueryClient()
  const path = `/admin/projects/${encodeURIComponent(id)}/members`
  const query = useQuery({ ...apiQuery<Member[]>(path + "?first=" + first), queryKey: [path, String(first)] })
  const group = useMutation({
    retry: false,
    mutationFn: async () => {
      const response = await fetch(`/api/v1/admin/projects/${encodeURIComponent(id)}/group`, {method:"POST"})
      if (!response.ok) throw new Error("Group setup failed. Check portal-members permissions on /projects.")
    },
    onSuccess: () => query.refetch(),
  })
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
    onSuccess: async () => {
      setUsername("")
      setFirst(0)
      await client.invalidateQueries({queryKey:[path]})
    },
  })
  return <Card className="gap-4 p-5 shadow-none">
    <CardTitle>Project members</CardTitle>
    <CardDescription>Direct members of /projects/{id} in Keycloak. Changes take effect on next sign-in.
      Existing sessions may last up to 30 minutes.</CardDescription>
    {query.isPending && <LoadingState />}
    {query.error instanceof ApiError && query.error.status === 409 ? <div className="space-y-2">
      <p>Keycloak group pending · /projects/{id}</p>
      <Button disabled={group.isPending} onClick={() => group.mutate()}>Set up group</Button>
      {group.isError && <p role="alert">{group.error.message}</p>}
    </div> : query.isError ? <ErrorState error={query.error} retry={() => void query.refetch()} /> : query.data && <>
      <form className="flex flex-wrap gap-2" onSubmit={event => {
        event.preventDefault()
        if (!edit.isPending && username.trim()) edit.mutate({ action:"add", username:username.trim() })
      }}>
        <Input className="max-w-sm" aria-label="Keycloak username" placeholder="Exact Keycloak username"
          required maxLength={255} value={username} disabled={edit.isPending} onChange={e => setUsername(e.target.value)} />
        <Button disabled={!username.trim() || edit.isPending}>Add member</Button>
      </form>
      {edit.isError && <p role="alert" className="text-destructive">{edit.error.message}</p>}
      {edit.isSuccess && <p role="status">Membership updated.</p>}
      {!query.data.length && <p>No direct members on this page.</p>}
      <ul className="divide-y">{query.data.slice(0,50).map(m =>
        <li className="flex items-center justify-between gap-2 py-2" key={m.id}>
          <span className="break-all">{m.username}</span>
          <Button disabled={edit.isPending} variant="outline" onClick={() => {
            if (window.confirm(`Remove ${m.username} from ${id}?`))
              edit.mutate({action:"remove", username:m.username, member_id:m.id})
          }}>Remove</Button>
        </li>)}</ul>
      {(first > 0 || query.data.length > 50) && <div className="flex gap-2">
        <Button disabled={!first || edit.isPending} onClick={() => setFirst(first-50)}>Previous</Button>
        <Button disabled={query.data.length <= 50 || edit.isPending} onClick={() => setFirst(first+50)}>Next</Button>
      </div>}
    </>}
  </Card>
}
