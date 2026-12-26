import { PodIssue } from "@/components/common/pod-issue"
import { postApi } from "@/lib/api"
import { EmptyState, QueryFeedback } from "@/components/common/feedback"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { projectQuery } from "../projects/api"
import { PodLogs } from "@/components/logs/pod-logs"
import { ProjectAction } from "@/components/common/project-action"
import { Link, useSearchParams } from "react-router"
import { useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Ellipsis, ExternalLink, Plus, SquareTerminal } from "lucide-react"
import { mineQuery, workspaceQuery, type Inventory, type Workspace } from "./api"
import { Button } from "@/components/ui/button"
import { Card, CardTitle } from "@/components/ui/card"
import { StatusBadge } from "@/components/common/status-badge"
import { ConfirmAction } from "@/components/common/confirm-action"
import { WorkspaceForm } from "./workspace-form"
import { cpuLabel, memoryLabel } from "@/lib/format-compute"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"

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

export function Workspaces({project,inventory,refresh,compact=false}: {
  project:string;inventory?:Inventory;refresh?:()=>void;compact?:boolean
}) {
  const client=useQueryClient()
  const base = `/projects/${encodeURIComponent(project)}/workspaces`
  const query = useDashboardQuery({...workspaceQuery(base), enabled:!inventory})
  const data = inventory ?? query.data
  const [params, setParams] = useSearchParams()
  const creating = !compact && params.get("create") === "workspace" && (!inventory || params.get("project") === project)
  function setCreating(value: boolean) {
    const next = new URLSearchParams(params)
    if (value) {
      next.set("create", "workspace")
      if (inventory) next.set("project", project)
    } else next.delete("create")
    setParams(next, { replace: true })
  }
  const [preview, setPreview] = useState<string | null>(null)
  const change = useMutation({
    mutationFn: async ({path, body, port}: Change) => {
      const response = await postApi(base + path + (port ? `?port=${port}` : ""), body, "Check the workspace settings.")
      if (path.endsWith("/open")) {
        const result = await response.json()
        if (port === undefined) {
          try { sessionStorage.setItem("portal-last-workspace", path.split("/")[1]) } catch { /* Storage is optional. */ }
        }
        openEditor(result.url, result.ticket, port !== undefined)
      }
      if (!path) setCreating(false)
    },
    onSettled: (_,__,variables) => {
      if(!variables.path.endsWith("/open")) void client.invalidateQueries(projectQuery(project))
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
      {!compact && <Button variant={creating ? "outline" : "default"} disabled={change.isPending || (!creating && !data?.images.length)} onClick={() => setCreating(!creating)}>
        {!creating && <Plus/>}{creating ? "Cancel" : "New workspace"}
      </Button>}
    </div>
    {!compact && data && !data.images.length && <p className="text-sm">No development images are available. Contact your administrator.</p>}
    {!inventory && <QueryFeedback query={query} />}
    {change.error && <p role="alert" className="text-sm text-destructive">{change.error.message}</p>}
    {creating && data && !!data.images.length && <WorkspaceForm project={project} images={data.images} busy={change.isPending}
      submit={body=>change.mutate({path:"",body})}/>}
    {!compact && !creating && !!data?.images.length && data.items.length === 0 && <EmptyState message="No personal workspaces yet. Select New workspace to create one." />}
    {compact && data?.items.length===0 && <Link className="text-sm text-primary underline" to={base}>Create a workspace</Link>}
    {data?.items.map(w => {
      const stopped = w.state === "Stopped"
      const running = w.state === "Running"
      const act = (action:string) => change.mutate({path:`/${w.id}/${action}`})
      return <div className="flex flex-wrap items-center gap-2 border-t pt-4" key={w.id}>
        <div className="mr-auto min-w-0 space-y-1 [overflow-wrap:anywhere]">
          <div className="flex items-center gap-2 text-sm font-semibold">{w.name}<StatusBadge status={w.state}/></div>
          <p className="text-xs text-muted-foreground">{w.image} · {cpuLabel(w.cpu/1000)} · {memoryLabel(w.memory*2**20)}{w.gpu > 0 && " · " + w.gpu + " GPU"} · {w.home>=1024?w.home/1024+" TiB":w.home+" GiB"} home</p>
          {w.pods===null && <p className="text-xs text-muted-foreground">Pod placement unavailable</p>}
          {w.pods?.map((pod,i)=><div key={i} className="flex flex-wrap items-center gap-2 text-xs">
            <span>{pod.node_name ?? "Awaiting placement"} · {pod.phase}</span>
            <PodIssue reason={pod.reason} causes={pod.causes} />
            {!compact && pod.name && <PodLogs project={project} pod={pod.name}/>}
          </div>)}
          {w.state==="Starting" && <Link className="text-xs font-medium text-primary underline" to={"/projects/"+project+"/resources?section=events"}>
            {w.pods?.some(p => p.reason && p.reason !== "ContainerCreating") ? "Troubleshoot" : "View progress"}
          </Link>}
        </div>
        {running && <Button size="sm" disabled={change.isPending} onClick={()=>act("access/open")}>Open IDE <ExternalLink/></Button>}
        {stopped && <Button size="sm" disabled={change.isPending} onClick={()=>act("start")}>Start</Button>}
        {!compact && <>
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

type Project = { id: string; name: string }

export function WorkspaceSummary({ project, projects = [], managed = [] }: {
  project?: string; projects?: Project[]; managed?: Project[]
}) {
  const query = useDashboardQuery({ ...mineQuery, enabled: !project })
  const [last] = useState(() => {
    try { return sessionStorage.getItem("portal-last-workspace") } catch { return null }
  })
  if (project) return <Workspaces project={project} compact />
  if (!query.data) return <QueryFeedback query={query} />
  if (!query.data.enabled) return managed.length ? <div><ProjectAction action="service" projects={managed} /></div> : null
  const available = projects.filter(p => query.data.projects[p.id]?.images.length)
  const rank = (item: Workspace) => item.id === last ? 0 : item.state === "Running" ? 1 : 2
  const entries = Object.entries(query.data.projects).flatMap(([id, inventory]) => {
    if (!inventory?.items.length) return []
    const items = [...inventory.items].sort((a,b) => rank(a) - rank(b)).slice(0, 2)
    return [{ id, inventory: { ...inventory, items } }]
  }).sort((a,b) => rank(a.inventory.items[0]) - rank(b.inventory.items[0])).slice(0, 3)
  return <section className="grid min-w-0 gap-3" aria-label="Personal workspaces">
    <div className="flex flex-wrap items-center gap-3">
      <h2 className="text-lg font-semibold">My workspaces</h2>
      <Link className="mr-auto text-sm text-primary hover:underline" to="/workspaces">View all</Link>
      <ProjectAction action="workspace" projects={available} />
      <ProjectAction action="service" projects={managed} secondary={!!available.length} />
    </div>
    <QueryFeedback query={query} />
    {Object.values(query.data.projects).some(value => !value) && <p role="status" className="text-sm">
      Some projects could not be loaded. <Link to="/workspaces" className="underline">Check workspace access</Link>
    </p>}
    {entries.map(({id,inventory}) => <Workspaces key={id} project={id} compact inventory={inventory}
      refresh={() => void query.refetch()} />)}
    {!entries.length && <EmptyState message={available.length
      ? "Create a workspace to start coding. Your private files stay available when you stop it."
      : "No workspace environments are available. Check your project access."} />}
  </section>
}
