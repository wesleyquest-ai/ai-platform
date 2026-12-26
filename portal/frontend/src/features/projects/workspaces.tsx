import { PodLogs } from "./pod-logs"
import { Link } from "react-router"
import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Ellipsis, ExternalLink, Plus, SquareTerminal } from "lucide-react"
import { apiQuery } from "@/lib/api"
import { Button } from "@/components/ui/button"
import { Card, CardTitle } from "@/components/ui/card"
import { StatusBadge } from "@/components/common/status-badge"
import { ConfirmAction } from "@/components/common/confirm-action"
import { WorkspaceForm } from "./workspace-form"
import { cpuLabel, memoryLabel } from "@/lib/format-compute"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"

type Workspace = {
  pods?: null | {name?: string;node_name:string|null;phase:string;reason:string|null}[]
  id: string; name: string; state: string; image: string
  cpu: number; memory: number; gpu: number; home: number
}
type Inventory = { items: Workspace[]; images: string[] }
type Change = { path: string; body?: object; port?: number }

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

type Mine = {enabled:boolean;projects:Record<string,Inventory|null>}
export const mineQuery = apiQuery<Mine>("/workspaces/mine")

export function Workspaces({project,inventory,refresh,compact=false,filtered=false}: {
  project:string;inventory?:Inventory;filtered?:boolean;refresh?:()=>void;compact?:boolean
}) {
  const client=useQueryClient()
  const base = `/projects/${encodeURIComponent(project)}/workspaces`
  const query = useQuery({...apiQuery<Inventory>(base), enabled:!inventory, refetchInterval: 10000})
  const data = inventory ?? query.data
  const error = inventory ? null : query.error
  const [creating, setCreating] = useState(false)
  const [preview, setPreview] = useState<string | null>(null)
  const change = useMutation({
    mutationFn: async ({path, body, port}: Change) => {
      const response = await fetch("/api/v1" + base + path + (port ? `?port=${port}` : ""), {
        method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(body)
      })
      const result = await response.json()
      if (!response.ok) throw new Error(typeof result.detail === "string" ? result.detail : "Check the workspace settings.")
      if (path.endsWith("/open")) openEditor(result.url, result.ticket, port !== undefined)
      if (!path) setCreating(false)
    },
    onSettled: (_,__,variables) => {
      if(!variables.path.endsWith("/open")) void client.invalidateQueries({queryKey:["/projects/"+project]})
      if(refresh) {
        void client.invalidateQueries({queryKey:[base]})
        refresh()
      } else {
        void client.invalidateQueries(mineQuery)
        void query.refetch()
      }
    },
  })
  const [deleting,setDeleting] = useState<Workspace>()
  return <Card className="min-w-0 gap-4 p-5 shadow-none">
    {deleting && <ConfirmAction destructive title="Delete workspace" cancel={()=>setDeleting(undefined)}
      description={`Permanently delete ${project} / ${deleting.name} and its private home? Shared files will stay.`}
      confirm={()=>change.mutate({path:"/"+deleting.id+"/delete"})}/>}
    <div className="flex flex-wrap items-center gap-3">
      <SquareTerminal className="size-5" />
      <CardTitle className="mr-auto">{inventory?<Link className="hover:underline" to={"/projects/"+project+"/workspaces"}>{project}</Link>:"My workspaces"}</CardTitle>
      {!compact && <Button size="sm" disabled={!data || change.isPending} onClick={() => setCreating(!creating)}>
        {!creating && <Plus/>}{creating ? "Cancel" : "New workspace"}
      </Button>}
    </div>
    {(change.error || error) && <p role="alert" className="text-sm text-destructive">{(change.error || error)?.message}</p>}
    {creating && data && <WorkspaceForm project={project} images={data.images} busy={change.isPending}
      submit={body=>change.mutate({path:"",body})}/>}
    {!compact && !creating && data?.items.length === 0 && <p className="text-sm text-muted-foreground">{filtered?"No matching workspaces.":"No personal workspaces in this project yet."}</p>}
    {compact && data?.items.length===0 && <Link className="text-sm text-primary underline" to={base}>Create a workspace</Link>}
    {data?.items.map(w => {
      const stopped = w.state === "Stopped"
      const running = w.state === "Running"
      const act = (action:string) => change.mutate({path:`/${w.id}/${action}`})
      return <div className="flex flex-wrap items-center gap-2 border-t pt-4" key={w.id}>
        <div className="mr-auto min-w-0 space-y-1 [overflow-wrap:anywhere]">
          <div className="flex items-center gap-2 text-sm font-semibold">{w.name}<StatusBadge status={w.state}/></div>
          <p className="text-xs text-muted-foreground">{w.image} · {cpuLabel(w.cpu/1000)} · {memoryLabel(w.memory*2**20)} · {w.gpu} GPU · {w.home>=1024?w.home/1024+" TiB":w.home+" GiB"} home</p>
          {w.pods===null && <p className="text-xs text-muted-foreground">Pod placement unavailable</p>}
          {w.pods?.map((pod,i)=><div key={i} className="flex flex-wrap items-center gap-2 text-xs">
            {pod.node_name ?? "Unassigned"} · {pod.phase} {pod.reason && "· "+pod.reason}
            {!compact && pod.name && <PodLogs project={project} pod={pod.name}/>}
          </div>)}
          {w.state==="Starting" && <Link className="text-xs underline" to={"/projects/"+project+"/resources?section=events"}>Check project events</Link>}
        </div>
        {running && <Button size="sm" disabled={change.isPending} onClick={()=>act("access/open")}>Open IDE <ExternalLink/></Button>}
        {!compact && <>
        {stopped && <Button size="sm" disabled={change.isPending} onClick={()=>act("start")}>Start</Button>}
        {(running || stopped || w.state==="Starting") && <DropdownMenu>
          <DropdownMenuTrigger asChild><Button size="sm" variant="outline" aria-label={"Actions for "+w.name} disabled={change.isPending}><Ellipsis/></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {running && <DropdownMenuItem onSelect={()=>setPreview(preview===w.id?null:w.id)}>{preview===w.id?"Close preview":"Preview"}</DropdownMenuItem>}
            {running && <DropdownMenuItem onSelect={()=>act("restart")}>Restart</DropdownMenuItem>}
            {stopped ? <DropdownMenuItem variant="destructive" onSelect={()=>setDeleting(w)}>Delete</DropdownMenuItem>
              : <DropdownMenuItem onSelect={()=>act("stop")}>Stop</DropdownMenuItem>}
          </DropdownMenuContent>
        </DropdownMenu>}
        {running && preview === w.id && <form className="flex w-full flex-wrap items-center gap-3 rounded-lg border bg-muted/20 p-3 text-sm"
          onSubmit={event => {
            event.preventDefault()
            const port = Number(new FormData(event.currentTarget).get("port"))
            change.mutate({path: `/${w.id}/access/open`, port})
          }}>
          <label className="flex items-center gap-2">Port
            <Input name="port" className="w-24" type="number" required min={1} max={65535} defaultValue={8000}
              onInput={e => e.currentTarget.setCustomValidity(e.currentTarget.valueAsNumber === 8080 ? "Port 8080 is reserved for the IDE." : "")}/>
          </label>
          <Button size="sm" type="submit" disabled={change.isPending}>Open in new tab <ExternalLink/></Button>
          <span className="text-xs text-muted-foreground">Only preview apps you trust. They share the IDE’s browser origin.</span>
        </form>}
        </>}
      </div>
    })}
  </Card>
}

export function WorkspaceSummary({project}:{project?:string}) {
  const query = useQuery({...mineQuery, enabled:!project,refetchInterval:30000})
  if (project) return <Workspaces project={project} compact/>
  if (query.isError) return <p role="status">Workspace summary unavailable.</p>
  if (!query.data?.enabled) return null
  const entries = Object.entries(query.data.projects).filter(([,inv])=>inv?.items.length).slice(0,3)
  return <div className="grid min-w-0 gap-3">
    <div className="flex items-center justify-between"><h2 className="font-semibold">My workspaces</h2>
      <Link to="/workspaces" className="text-sm text-primary hover:underline">View all</Link></div>
    {entries.map(([key,inv])=><Workspaces key={key} project={key} compact inventory={{...inv!,items:inv!.items.slice(0,2)}} refresh={()=>void query.refetch()}/>)}
    {!entries.length && <Link to="/workspaces" className="text-sm text-primary hover:underline">Manage workspaces</Link>}
  </div>
}
