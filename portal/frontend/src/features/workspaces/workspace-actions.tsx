import { postApi } from "@/lib/api"
import { projectQuery } from "../projects/api"
import { sessionQuery } from "../auth/api"
import { useState } from "react"
import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query"
import { Button } from "@/components/ui/button"
import { ConfirmAction } from "@/components/common/confirm-action"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Ellipsis, ExternalLink } from "lucide-react"
import { mineQuery, workspaceQuery, type Workspace } from "./api"

type Change = { path: string; body?: object; port?: number }

function recentKey(userId: string) {
  return "portal-last-workspace:" + userId
}

export function recentWorkspace(userId: string) {
  try { return localStorage.getItem(recentKey(userId)) } catch { return null }
}

function openEditor(url: string, ticket: string, preview: boolean) {
  const form = document.createElement("form")
  form.method = "post"
  form.action = url
  if (preview) {
    form.target = "_blank"
    form.rel = "noopener"
  }
  const field = document.createElement("input")
  field.type = "hidden"
  field.name = "ticket"
  field.value = ticket
  form.append(field)
  document.body.append(form)
  form.submit()
  form.remove()
}

export function useWorkspaceChange(project: string, id = "create") {
  const client = useQueryClient()
  const base = "/projects/" + encodeURIComponent(project) + "/workspaces"
  const mutationKey = ["workspace", project, id]
  const pending = useIsMutating({mutationKey}) > 0
  const change = useMutation({
    mutationKey, retry: false,
    mutationFn: async ({path, body, port}: Change) => {
      const response = await postApi(base + path + (port ? `?port=${port}` : ""), body, "Check the workspace settings.")
      if (path.endsWith("/open")) {
        const result = await response.json()
        if (port === undefined) {
          const user = client.getQueryData(sessionQuery.queryKey)?.user
          if (user) {
            try { localStorage.setItem(recentKey(user.id), project + "/" + path.split("/")[1]) } catch { /* Storage is optional. */ }
          }
        }
        openEditor(result.url, result.ticket, port !== undefined)
      }
    },
    onSettled: (_, __, variables) => {
      if (variables.path.endsWith("/open")) return
      void client.invalidateQueries(projectQuery(project))
      void client.invalidateQueries(workspaceQuery(base))
      void client.invalidateQueries(mineQuery)
      void client.invalidateQueries({queryKey:["activity"]})
    },
  })
  return { ...change, isPending: pending || change.isPending }
}

export function WorkspaceActions({project, workspace:w, compact=false, featured=false}: {
  project:string; workspace:Workspace; compact?:boolean; featured?:boolean
}) {
  const change = useWorkspaceChange(project, w.id)
  const [preview,setPreview] = useState(false)
  const [deleting,setDeleting] = useState(false)
  const stopped = w.state === "Stopped"
  const running = w.state === "Running"
  const act = (action:string) => change.mutate({path:`/${w.id}/${action}`})
  return <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
    {deleting && <ConfirmAction destructive title="Delete workspace" cancel={()=>setDeleting(false)}
      description={`Permanently delete ${project} / ${w.name} and its private home? Shared files will stay.`}
      confirm={()=>{setDeleting(false);change.mutate({path:"/"+w.id+"/delete"})}}/>}
    {running && <Button size={featured ? "default" : "sm"} disabled={change.isPending} onClick={()=>act("access/open")}>Open IDE <ExternalLink/></Button>}
    {stopped && <Button size={featured ? "default" : "sm"} disabled={change.isPending} onClick={()=>act("start")}>{featured ? "Start workspace" : "Start"}</Button>}
    {!compact && (running || stopped || w.state==="Starting") && <DropdownMenu>
      <DropdownMenuTrigger asChild><Button size="sm" variant="outline" aria-label={"Actions for "+w.name} disabled={change.isPending}><Ellipsis/></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {running && <DropdownMenuItem onSelect={()=>setPreview(!preview)}>{preview?"Close preview":"Preview"}</DropdownMenuItem>}
        {running && <DropdownMenuItem onSelect={()=>act("restart")}>Restart</DropdownMenuItem>}
        {stopped ? <DropdownMenuItem variant="destructive" onSelect={()=>setDeleting(true)}>Delete</DropdownMenuItem>
          : <DropdownMenuItem onSelect={()=>act("stop")}>Stop</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>}
    {change.isPending && <span role="status" className="text-xs text-muted-foreground">Working…</span>}
    {change.error && <span role="alert" className="w-full text-left text-xs text-destructive [overflow-wrap:anywhere]">{change.error.message}</span>}
    {!compact && running && preview && <form className="flex min-w-0 w-full flex-wrap items-center gap-3 rounded-lg border bg-muted/20 p-3 text-sm"
      onSubmit={event => {
        event.preventDefault()
        const port = Number(new FormData(event.currentTarget).get("port"))
        change.mutate({path: `/${w.id}/access/open`, port})
      }}>
      <label className="flex flex-wrap items-center gap-2">Port
        <Input name="port" className="w-24" type="number" required min={1} max={65535} defaultValue={8000}
          onInput={e => e.currentTarget.setCustomValidity(e.currentTarget.valueAsNumber === 8080 ? "Port 8080 is reserved for the IDE." : "")}/>
      </label>
      <Button size="sm" type="submit" disabled={change.isPending}>Open in new tab <ExternalLink/></Button>
      <span className="text-xs text-muted-foreground">Only preview apps you trust. They share the IDE’s browser origin.</span>
    </form>}
  </div>
}
