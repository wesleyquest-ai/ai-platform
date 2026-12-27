import { useState } from "react"
import { ChevronDown, Settings, Terminal } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { EnvironmentBadge } from "@/components/common/environment-badge"
import { RelativeTime } from "@/components/common/refresh"
import { imageVersion, ReleaseStatus } from "./release-status"
import { Promote } from "./promotion"
import { PodIssue } from "@/components/common/pod-issue"
import { QueryFeedback } from "@/components/common/feedback"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { modeName } from "./service-exposure"
import { ServiceLogs, ServiceMetrics } from "./service-observability"
import { DevelopmentDelivery } from "./development-delivery"
import { CopyButton } from "@/components/operations/copy-button"
import { sessionQuery } from "../auth/api"
import { ServiceSettings } from "./service-settings"
import { ReleaseControls } from "./release-controls"
import { useQuery } from "@tanstack/react-query"
import { Sheet, SheetContent, SheetTitle, SheetDescription } from "@/components/ui/sheet"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { attention, failed, deploymentDetailsQuery, refreshInterval, type Release } from "./api"

type Detail = Release & {
  traffic?: {requests:number;errors:number;end:number}|null
  access?: { url: string; port: number; workspace: boolean } | null
  managed?: boolean
  source_repository?: string
  started?: string
  finished?: string
  resources?: { kind: string; name: string; sync: string | null }[]
  rollout?: {
    updated: number
    available: number
    issues: string[]
    replicas: string[]
    pods: { name: string; phase: string; is_ready: boolean; reason: string | null; restarts: number }[]
    events: { time: string; object: string; type: string; reason: string; hint?: string | null }[]
  }
}

const date = (value?: string | null) => value ? new Date(value).toLocaleString() : "—"
const content = "space-y-3 overflow-y-auto py-4 text-sm [overflow-wrap:anywhere]"

function ServiceAccess({ row }: { row: Detail }) {
  const endpoint = row.access
  const command = "curl " + endpoint?.url
  return <>
    {row.managed && <div className="space-y-2 border-b pb-4">
      <h3 className="font-semibold">Service access · {modeName(row.exposure)}</h3>
      {row.external_url ? <div className="flex flex-wrap items-center gap-2">
        <a className="min-w-0 flex-1 break-all underline" href={row.external_url} target="_blank" rel="noopener noreferrer">{row.external_url} ↗</a>
        <CopyButton text={row.external_url} label="Copy external URL" />
      </div> : <p className="text-muted-foreground">No external endpoint configured.</p>}
    </div>}
    {!endpoint ? <p className="text-muted-foreground">No internal HTTP endpoint. Check the service port.</p> : <>
    <h3 className="font-semibold">Internal endpoint</h3>
    <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/40 p-3">
      <code className="min-w-0 flex-1 select-all break-all">{endpoint.url}</code>
      <CopyButton text={endpoint.url} label="Copy URL" />
    </div>
    <p className="text-muted-foreground">ClusterIP · HTTP · Port {endpoint.port}</p>
    <div className="space-y-3 border-t pt-4">
      <h3 className="font-semibold">Workspace access</h3>
      {row.environment === "prod" ? <p>Production is isolated from development workspaces.</p> :
        !endpoint.workspace ? <p>Workspace access is unavailable for this service. Check its pod label and network policies.</p> :
        <>
          <p>Run in a workspace in <strong>{row.namespace}</strong>.</p>
          {!row.ready && <p role="status">Waiting for a ready pod.</p>}
          <div className="flex flex-wrap items-center gap-2 rounded-md border p-3">
            <code className="min-w-0 flex-1 select-all break-all">{command}</code>
            <CopyButton text={command} label="Copy command" />
          </div>
        </>}
    </div>
    </>}
  </>
}

export function DeploymentSheet({ release, close }: { release: Release; close: () => void }) {
  const [tab, setTab] = useState("Overview")
  const [logPod, setLogPod] = useState<string>()
  const user = useQuery(sessionQuery).data?.user
  const role = user?.roles?.[release.project]
  const permitted = user?.admin || role==="owner" || (role==="developer" && release.environment==="dev")
  const params = new URLSearchParams({ project: release.project, application: release.application })
  const query = useDashboardQuery({ ...deploymentDetailsQuery<Detail>(params), refetchInterval: refreshInterval })
  const row = query.data?.find(r => r.application === release.application)
  const manage = row?.managed && (user?.admin || role==="owner")
  const live = row?.rollout
  const pods=live?.pods.map(p=>p.name)??[]
  const issue = live?.pods.find(p => !p.is_ready && p.reason && p.reason !== "ContainerCreating")
  const previous = issue && (issue.reason === "CrashLoopBackOff" || issue.restarts > 0)
  const secondary = ["Resources", "Access", "Details"]
  function show(value: string) {
    setLogPod(undefined)
    setTab(value)
  }
  const active = (tab === "Settings" && !manage) || (["Deploy", "Logs"].includes(tab) && !permitted) ? "Overview" : tab
  const image = (row ?? release).images[0]
  return <Sheet open onOpenChange={open => { if (!open) close() }}>
    <SheetContent className="w-full gap-2 overflow-hidden p-4 sm:max-w-full sm:p-5 md:max-w-xl">
      <SheetTitle className="flex flex-wrap items-center gap-2 break-all pr-8 text-xl">
        {release.service} <EnvironmentBadge environment={release.environment} />
      </SheetTitle>
      <SheetDescription className="break-all">
        {release.project} / {release.environment === "prod" ? "Production" : "Development"} / {image ? imageVersion(image) : "Pending image"}
      </SheetDescription>
      <QueryFeedback query={query} />
      {query.data && (!row ? <p>This service is no longer listed. Refresh deployments to check the current state.</p> :
        <Tabs value={active} onValueChange={show} activationMode="manual" className="min-h-0 flex-1">
          <div className="relative flex shrink-0 items-start gap-1 border-b py-1">
            <TabsList variant="line" aria-label="Deployment views" className="min-w-0 flex-1 flex-wrap justify-start gap-x-0 gap-y-2 p-0 group-data-[orientation=horizontal]/tabs:h-auto">
              {["Overview", ...(permitted ? ["Logs"] : []), "Metrics", "Events", ...(secondary.includes(active) ? [active] : [])].map(name =>
                <TabsTrigger key={name} value={name} className="h-9 flex-none px-1.5 text-xs after:bg-primary data-[state=active]:text-primary">{name}</TabsTrigger>)}
              {permitted && <span aria-hidden className="w-full min-[550px]:hidden" />}
              {manage && <TabsTrigger value="Settings" aria-label="Settings" title="Settings" className="h-8 flex-none px-2 text-xs min-[550px]:ml-auto"><Settings /><span className="min-[550px]:sr-only">Settings</span></TabsTrigger>}
              {permitted && <TabsTrigger value="Deploy" className="h-8 flex-none px-1 text-xs">
                <span className="rounded-md bg-primary px-3 py-2 text-primary-foreground">Deploy</span>
              </TabsTrigger>}
            </TabsList>
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button size="sm" variant="ghost" aria-label="More" className="mt-0.5 px-1.5 text-xs"><span className="max-[380px]:sr-only">More</span><ChevronDown /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {secondary.map(name => <DropdownMenuItem key={name} onSelect={()=>show(name)}>{name}</DropdownMenuItem>)}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <TabsContent value="Overview" className={content}>
            {(attention(row) || issue || live?.issues.length || row.conditions.length) ? <section className="space-y-3 rounded-lg border border-destructive/25 bg-destructive-subtle/60 p-4">
              <ReleaseStatus row={row} />
              {issue && <PodIssue reason={issue.reason} />}
              {!issue && (row.conditions[0] || live?.issues[0]) && <p>{row.conditions[0] || live?.issues[0]}</p>}
              <div className="flex flex-wrap gap-2">
                {permitted && pods.length > 0 && <Button size="sm" variant="outline" onClick={()=>{
                  setLogPod(issue?.name)
                  setTab("Logs")
                }}><Terminal />{previous ? "Previous logs" : "View logs"}</Button>}
                <Button size="sm" variant="outline" onClick={()=>show("Events")}>View events</Button>
              </div>
            </section> : <ReleaseStatus row={row} />}
            {live ? <div className="grid grid-cols-3 gap-2 rounded-lg border p-3">
              {[["Ready",row.ready],["Updated",live.updated],["Available",live.available]].map(([label,value]) =>
                <div key={label} className="text-xs text-muted-foreground">{label}
                  <div className="mt-1 tabular-nums"><strong className="text-lg text-foreground">{value ?? "—"}</strong> / {row.desired ?? "—"}</div>
                </div>)}
            </div> : <p className="text-muted-foreground">No matching Deployment reported.</p>}
            <dl className="divide-y [&>div]:flex [&>div]:flex-wrap [&>div]:justify-between [&>div]:gap-2 [&>div]:py-2.5 [&_dt]:text-muted-foreground">
              {(failed(row) || row.sync !== "Synced") && <div><dt>Service health</dt><dd>{row.health}</dd></div>}
              <div><dt>GitOps sync</dt><dd>{row.sync}</dd></div>
              <div><dt>Last sync operation</dt><dd className={failed(row) ? "text-destructive" : ""}>{row.operation ?? "—"}</dd></div>
              {row.history[0]?.deployed && <div><dt>Deployed</dt><dd><RelativeTime time={Date.parse(row.history[0].deployed)} /></dd></div>}
              <div><dt>Access</dt><dd><button className="text-primary underline" onClick={()=>show("Access")}>{row.exposure ? modeName(row.exposure) : "View access"}</button></dd></div>
            </dl>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={()=>show("Resources")}>Pod details</Button>
              <Button size="sm" variant="outline" onClick={()=>show("Details")}>Image & history</Button>
            </div>
            <RelativeTime time={query.dataUpdatedAt} prefix="Updated " />
          </TabsContent>
          {permitted && <TabsContent value="Logs" className="flex min-h-0 flex-col gap-3 overflow-y-auto py-3 text-sm">
            <ServiceLogs row={row} pods={pods} initialPod={logPod} previous={!!logPod && issue?.name === logPod && !!previous}/>
          </TabsContent>}
          <TabsContent value="Metrics" className={content}><ServiceMetrics row={row} pods={pods}/></TabsContent>
          <TabsContent value="Events" className={content}>
            {[...row.conditions,...(live?.issues ?? [])].map((c,i)=><p key={i} className="text-destructive">{c}</p>)}
            {!live?.events.length && <p>No recent events available.</p>}
            {live?.events.map((event,i)=><div key={i} className="border-b pb-2">
              <div className="text-xs text-muted-foreground">{date(event.time)} · {event.object}</div>
              <span className={event.type==="Warning"?"text-destructive":"font-medium"}>{event.type} · {event.reason}</span>
              {event.hint && <p>{event.hint}</p>}
            </div>)}
          </TabsContent>
          <TabsContent value="Resources" className={content}>
            {row.resources?.map(r=><p key={r.kind}>{r.kind} / {r.name} · {r.sync ?? "—"}</p>)}
            {live?.replicas.map(name=><p key={name}>ReplicaSet / {name}</p>)}
            <h3 className="font-semibold">Pods</h3>
            {!live?.pods.length && <p>No matching Pods reported.</p>}
            {live?.pods.map(p=><div key={p.name} className="border-b pb-2">
              <code>{p.name}</code>
              <p>{p.phase} · {p.is_ready?"Ready":"Not ready"} · Restarts {p.restarts}</p>
              <PodIssue reason={p.reason} />
            </div>)}
          </TabsContent>
          <TabsContent value="Access" className={content}><ServiceAccess row={row}/></TabsContent>
          {manage && <TabsContent value="Settings" className={content}>{row.environment==="dev" && <DevelopmentDelivery row={row}/>}<ServiceSettings row={row}/></TabsContent>}
          {permitted && <TabsContent value="Deploy" className={content}><Promote row={row}/><ReleaseControls row={row}/></TabsContent>}
          <TabsContent value="Details" className={content}>
            <p>Namespace · <code>{row.namespace}</code></p>
            <p>Application · <code>{row.application}</code></p>
            <p>Started · {date(row.started)}</p>
            {row.finished && <p>Finished · {date(row.finished)}</p>}
            {row.source_repository && <p>Source repository · <code>{row.source_repository}</code></p>}
            <div className="flex flex-wrap items-center gap-2">Compared GitOps revision · <code>{row.revision ?? "—"}</code>
              {row.revision && <CopyButton key={row.revision} text={row.revision} label="Copy revision"/>}
            </div>
            <h3 className="font-medium">Container images</h3>
            {!row.images.length && <p>No image reported.</p>}
            {row.images.map(image=><div key={image} className="flex flex-wrap items-center gap-2">
              <code className="min-w-0 flex-1 break-all">{image}</code><CopyButton text={image} label="Copy image"/>
            </div>)}
            <h3 className="font-medium">Recent deployments · GitOps revisions</h3>
            {!row.history.length && <p>No history available.</p>}
            {row.history.map((h,i)=><div key={h.revision+"-"+i} className="flex flex-wrap items-center gap-2">
              {date(h.deployed)} · <code>{h.revision ?? "—"}</code>
              {h.revision && <CopyButton text={h.revision} label="Copy revision"/>}
            </div>)}
          </TabsContent>
        </Tabs>)}
    </SheetContent>
  </Sheet>
}
