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
import { deploymentDetailsQuery, refreshInterval, type Release } from "./api"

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
  if (!endpoint) return <p className="text-muted-foreground">
    No matching internal HTTP endpoint found. Check the ClusterIP Service and its named HTTP port.
  </p>
  const command = "curl " + endpoint.url
  return <>
    {row.managed && <div className="space-y-2 border-b pb-4">
      <h3 className="font-semibold">Service access · {modeName(row.exposure)}</h3>
      {row.external_url ? <div className="flex flex-wrap items-center gap-2">
        <a className="min-w-0 flex-1 break-all underline" href={row.external_url} target="_blank" rel="noopener noreferrer">{row.external_url} ↗</a>
        <CopyButton text={row.external_url} label="Copy external URL" />
      </div> : <p className="text-muted-foreground">No external endpoint configured.</p>}
    </div>}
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
  </>
}

export function DeploymentSheet({ release, close }: { release: Release; close: () => void }) {
  const user = useQuery(sessionQuery).data?.user
  const role = user?.roles?.[release.project]
  const permitted = user?.admin || role==="owner" || (role==="developer" && release.environment==="dev")
  const params = new URLSearchParams({ project: release.project, application: release.application })
  const query = useDashboardQuery({ ...deploymentDetailsQuery<Detail>(params), refetchInterval: refreshInterval })
  const row = query.data?.find(r => r.application === release.application)
  const manage = row?.managed && (user?.admin || role==="owner")
  const live = row?.rollout
  const pods=live?.pods.map(p=>p.name)??[]
  const problems = live?.pods.filter(p => !p.is_ready && p.reason) ?? []
  return <Sheet open onOpenChange={open => { if (!open) close() }}>
    <SheetContent className="w-full gap-2 overflow-hidden p-4 sm:max-w-full sm:p-5 md:max-w-xl">
      <SheetTitle className="break-all pr-8">{release.service} · {release.environment}</SheetTitle>
      <SheetDescription>{release.namespace} · {release.application}</SheetDescription>
      <QueryFeedback query={query} />
      {query.data && (!row ? <p>This service is no longer listed. Refresh deployments to check the current state.</p> :
        <Tabs defaultValue="Overview" className="min-h-0 flex-1">
          <TabsList variant="line" aria-label="Deployment views" className="w-full shrink-0 flex-wrap justify-start border-b group-data-[orientation=horizontal]/tabs:h-auto">
            {["Overview",...(permitted?["Logs"]:[]),"Metrics","Events","Resources","Access","Details",...(permitted?["Deploy"]:[]),...(manage?["Settings"]:[])].map(tab =>
              <TabsTrigger key={tab} value={tab} className="h-8 px-1 text-xs sm:text-sm">{tab}</TabsTrigger>)}
          </TabsList>
          <TabsContent value="Overview" className={content}>
            <h3 className="font-semibold">{row.sync} · {row.health}</h3>
            <p>Last sync operation · {row.operation ?? "—"}</p>
            <p>Started · {date(row.started)}</p>
            {row.finished && <p>Finished · {date(row.finished)}</p>}
            {live ? <div className="grid grid-cols-3 gap-2 border-y py-4">
              {[["Ready",row.ready],["Updated",live.updated],["Available",live.available]].map(([label,value]) =>
                <div key={label}><div className="text-muted-foreground">{label}</div>
                  <strong className="text-lg tabular-nums">{value} / {row.desired}</strong></div>)}
            </div> : <p>No matching Deployment reported.</p>}
            {[...row.conditions,...(live?.issues ?? [])].map((c,i)=><p key={i} className="text-destructive">{c}</p>)}
            {problems.map(p=><div key={p.name} className="rounded-lg border p-3"><strong>{p.name}</strong><PodIssue reason={p.reason} /></div>)}
            <p className="text-xs text-muted-foreground">Updated {date(new Date(query.dataUpdatedAt).toISOString())}</p>
          </TabsContent>
          {permitted && <TabsContent value="Logs" className="flex min-h-0 flex-col gap-3 overflow-y-auto py-3 text-sm">
            <ServiceLogs row={row} pods={pods}/>
          </TabsContent>}
          <TabsContent value="Metrics" className={content}><ServiceMetrics row={row} pods={pods}/></TabsContent>
          <TabsContent value="Events" className={content}>
            <p className="text-muted-foreground">Recent Kubernetes events for this Deployment and its resources. Newest first.</p>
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
          {permitted && <TabsContent value="Deploy" className={content}><ReleaseControls row={row}/></TabsContent>}
          <TabsContent value="Details" className={content}>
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
