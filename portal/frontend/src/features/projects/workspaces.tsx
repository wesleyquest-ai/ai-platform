import { Link } from "react-router"
import { useState, type FormEvent } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ExternalLink, Plus, SquareTerminal } from "lucide-react"
import { apiQuery } from "@/lib/api"
import { Button } from "@/components/ui/button"
import { Card, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"

type Workspace = {
  id: string; name: string; state: string; image: string
  cpu: number; memory: number; gpu: number; home: number
}
type Inventory = { items: Workspace[]; images: string[] }
type Change = { path: string; body?: object; port?: number }

const resources = [
  ["cpu", "CPU (m)", 100, 128000, 500],
  ["memory", "Memory (MiB)", 256, 1048576, 1024],
  ["gpu", "GPU", 0, 16, 0],
  ["home", "Home (GiB)", 1, 4096, 10],
] as const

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
    onSettled: () => {
      if(refresh) {
        void client.invalidateQueries({queryKey:[base]})
        refresh()
      } else {
        void client.invalidateQueries(mineQuery)
        void query.refetch()
      }
    },
  })
  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    change.mutate({path:"", body:{
      name: form.get("name"), image: form.get("image"),
      ...Object.fromEntries(resources.map(([key]) => [key, Number(form.get(key))])),
    }})
  }
  return <Card className="gap-4 p-5 shadow-none">
    <div className="flex flex-wrap items-center gap-3">
      <SquareTerminal className="size-5" />
      <CardTitle className="mr-auto">{inventory?<Link className="hover:underline" to={"/projects/"+project+"/workspaces"}>{project}</Link>:"My workspaces"}</CardTitle>
      {!compact && <Button size="sm" disabled={!data || change.isPending} onClick={() => setCreating(!creating)}>
        {!creating && <Plus/>}{creating ? "Cancel" : "New workspace"}
      </Button>}
    </div>
    {(change.error || error) && <p role="alert" className="text-sm text-destructive">{(change.error || error)?.message}</p>}
    {creating && data && <form onSubmit={create} className="grid gap-3 rounded-lg border bg-muted/20 p-4 text-sm sm:grid-cols-4">
      <label className="space-y-1 sm:col-span-2">Name
        <Input name="name" required maxLength={32} pattern="[a-z][a-z0-9\-]{0,31}" placeholder="model-research"/>
      </label>
      <label className="space-y-1 sm:col-span-2">Image
        <select required name="image" className="block h-9 w-full rounded-md border bg-background px-2">
          {data.images.map(image => <option key={image}>{image}</option>)}
        </select>
      </label>
      {resources.map(([key,label,min,max,value]) => <label className="space-y-1" key={key}>{label}
        <Input name={key} type="number" required min={min} max={max} defaultValue={value}/>
      </label>)}
      <div className="flex flex-wrap items-center justify-between gap-3 sm:col-span-4">
        <span className="text-muted-foreground">Private home · /project shared · /shared read-only</span>
        <Button size="sm" disabled={change.isPending}>Create workspace</Button>
      </div>
    </form>}
    {!compact && !creating && data?.items.length === 0 && <p className="text-sm text-muted-foreground">{filtered?"No matching workspaces.":"No personal workspaces in this project yet."}</p>}
    {compact && data?.items.length===0 && <Link className="text-sm text-primary underline" to={base}>Create a workspace</Link>}
    {data?.items.map(w => {
      const stopped = w.state === "Stopped"
      const running = w.state === "Running"
      const act = (action:string) => change.mutate({path:`/${w.id}/${action}`})
      return <div className="flex flex-wrap items-center gap-2 border-t pt-4" key={w.id}>
        <div className="mr-auto space-y-1">
          <div className="flex items-center gap-2 text-sm font-semibold">{w.name}<Badge variant="secondary">{w.state}</Badge></div>
          <p className="text-xs text-muted-foreground">{w.image} · {w.cpu}m CPU · {w.memory} MiB · {w.gpu} GPU · {w.home} GiB home</p>
        </div>
        {running && <Button size="sm" disabled={change.isPending} onClick={()=>act("access/open")}>Open IDE <ExternalLink/></Button>}
        {!compact && <>
        <Button size="sm" variant="outline" disabled={!running || change.isPending}
          aria-expanded={running && preview === w.id}
          onClick={() => setPreview(preview === w.id ? null : w.id)}>Preview</Button>
        {running && <Button size="sm" variant="outline" disabled={change.isPending} onClick={()=>act("restart")}>Restart</Button>}
        {(running || stopped || w.state === "Starting") && <Button variant="outline" size="sm" disabled={change.isPending}
          onClick={()=>act(stopped?"start":"stop")}>{stopped?"Start":"Stop"}</Button>}
        {stopped && <Button size="sm" variant="destructive" disabled={change.isPending} onClick={()=>{
          if (window.confirm(`Permanently delete ${w.name} and its private home? Shared files will stay.`)) act("delete")
        }}>Delete</Button>}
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
