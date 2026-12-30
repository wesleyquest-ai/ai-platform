import { cpuLabel, memoryLabel } from "@/lib/format-compute"
import { ViewTabs } from "@/components/common/view-tabs"
import {useSearchParams} from "react-router"
import {ChangeGuidance} from "./change-guidance"
import {activityKey} from "@/components/operations/api"
import { operationStatus,operationLabels } from "./labels"
import { postApi } from "@/lib/api"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { useEffect, type ReactNode } from "react"
import { Clock3 } from "lucide-react"
import { Logs } from "./operation-logs"
import { Steps } from "./operation-timeline"
import { Resources } from "./operation-resources"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Tabs, TabsContent, TabsTrigger } from "@/components/ui/tabs"
import { Button } from "@/components/ui/button"
import { ErrorState, LoadingState } from "@/components/common/feedback"
import { StatusBadge } from "@/components/common/status-badge"
import { elapsed, timeline, type Operation } from "./api"

import {SettingChanges} from "./setting-changes"
type Props = {summary: Operation; admin:boolean; now:number; actions:ReactNode}

export function OperationPanel(props:Props) {
  const [params,set]=useSearchParams()
  const tab=params.get("tab")??"overview"
  function setTab(value:string){
    const next=new URLSearchParams(params)
    if(value==="overview")next.delete("tab")
    else next.set("tab",value)
    set(next,{replace:true})
  }
  return <OperationContent key={props.summary.id} {...props} tab={tab} onTabChange={setTab}/>
}

function OperationContent({summary,admin,now,actions,tab,onTabChange}:Props & {
  tab:string; onTabChange:(value:string)=>void
}) {
  const service = summary.kind==="service"
  const detailed = service || (admin && summary.kind!=="workspace" && summary.kind!=="registry" && summary.kind!=="pipeline")
  const query = useDashboardQuery({...timeline(summary.id,service),enabled:detailed})
  const { refetch } = query
  const client = useQueryClient()
  const status = query.data?.op.status
  useEffect(() => {
    if (!detailed || !status || status === summary.status) return
    if (status === "Running") {
      void refetch()
    } else {
      void client.invalidateQueries({queryKey:activityKey})
    }
  }, [client,detailed,status,summary.status,refetch])
  const retry = useMutation({
    mutationFn: async (project: string) => {
      await postApi("/admin/deletions/" + encodeURIComponent(project) + "/retry", undefined,
        "Unable to retry cleanup. Refresh Activity.")
    },
    retry: false,
    onSuccess: () => Promise.all(["operations","activity"].map(key=>client.invalidateQueries({queryKey:[key]}))),
  })
  if (detailed && query.isError) return <ErrorState error={query.error} retry={() => void refetch()} />
  const data = detailed ? query.data : undefined
  if (detailed && !data) return <LoadingState />
  const op = data?.op ?? summary
  const events = data?.events ?? []
  const updated = detailed ? query.dataUpdatedAt : now
  const tabs = detailed ? ["Overview","Logs","Resources","Details"] : ["Overview","Details"]
  const {title,target} = operationLabels(op)
  return (
    <div className="flex h-full min-h-0 flex-col gap-3 text-sm">
      <header className="space-y-3">
        <div className="pr-20">
          <h2 className="text-lg font-semibold tracking-tight first-letter:uppercase">
            {title}
          </h2>
          <p className="break-all text-muted-foreground">
            {target}
          </p>
        </div>
        <div className="flex items-center justify-between">
          <StatusBadge status={operationStatus(op)} />
          <span className="flex items-center gap-1.5 text-xs tabular-nums">
            <Clock3 size={14} />
            {elapsed(op.started_at, op.status === "Running" ? updated : op.updated_at)}
          </span>
        </div>
        <div className="flex flex-wrap gap-2 empty:hidden">{actions}</div>
      </header>
      <Tabs value={tabs.some(t=>t.toLowerCase()===tab) ? tab : "overview"} onValueChange={onTabChange} className="min-h-0 min-w-0 flex-1 gap-0">
        <ViewTabs label="Operation views" value={tab}>
          {tabs.map((t) => (
            <TabsTrigger key={t} value={t.toLowerCase()}>
              {t}
            </TabsTrigger>
          ))}
        </ViewTabs>
        <TabsContent className="min-h-0 space-y-4 min-w-0 overflow-y-auto overscroll-contain [scrollbar-gutter:stable] py-4" value="overview">
          {op.failure && (
            <div role="alert" className="space-y-2 text-destructive">
              <p>{op.failure}</p>
              {admin && op.kind === "delete" && (
                <Button variant="outline" disabled={retry.isPending} onClick={() => retry.mutate(op.project)}>
                  Retry cleanup
                </Button>
              )}
              {retry.error?.message}
            </div>
          )}
          {op.kind==="pipeline" && op.run_id && <p>Pipeline run · <code className="break-all">{op.run_id}</code></p>}
          {op.kind!=="registry" && <Steps op={op} events={events} now={updated}/>}
          {op.kind === "delete" && op.status !== "Succeeded" && (
            <p className="text-muted-foreground">
              CPU and memory requests remain assigned until cleanup is verified.
            </p>
          )}
          <ChangeGuidance op={op} now={updated}/>
          {op.target && <SettingChanges target={op.target} onlyDiff/>}

          <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-1.5 border-t pt-4 text-sm">
            {(service || op.kind==="workspace" || op.kind==="pipeline") && <><dt className="text-muted-foreground">Project</dt><dd>{op.project}</dd></>}
            <dt className="text-muted-foreground">Requested by</dt>
            <dd className="break-all">{op.username}</dd>
            <dt className="text-muted-foreground">Started</dt>
            <dd>{new Date(op.started_at).toLocaleString()}</dd>
            {op.status !== "Running" && (
              <>
                <dt className="text-muted-foreground">{op.status === "Failed" ? "Failed" : op.status==="Unconfirmed"?"Last checked":"Completed"}</dt>
                <dd>{new Date(op.updated_at).toLocaleString()}</dd>
              </>
            )}
          </dl>

        </TabsContent>
        <TabsContent
          className="min-h-0 min-w-0 py-4 data-[state=active]:flex data-[state=active]:flex-col"
          value="logs"
        >
          <Logs op={op} events={events} />
        </TabsContent>
        <TabsContent className="min-h-0 min-w-0 overflow-y-auto overscroll-contain [scrollbar-gutter:stable] py-4" value="resources">
          {service ? (
            <div className="space-y-3">
              {Object.entries(op.resources ?? {}).map(([name, value]) => (
                <p key={name}>
                  <strong>{name}</strong> · {value}
                </p>
              ))}
              {!Object.keys(op.resources ?? {}).length && <p>No cluster observations yet.</p>}
            </div>
          ) : (
            <Resources op={op} />
          )}
        </TabsContent>
        <TabsContent
          value="details"
          className="min-h-0 space-y-3 min-w-0 overflow-y-auto overscroll-contain [scrollbar-gutter:stable] py-4 break-all"
        >
          <p>Operation ID · {op.id}</p>
          {detailed && op.actor && <p>Requester ID · {op.actor}</p>}
          {service && (
            <>
              <p>GitOps commit · {op.revision ?? "Pending"}</p>
              {Object.entries(op.target ?? {})
                .filter(([k]) => k !== "uid" && !k.startsWith("before_"))
                .map(([k, v]) => (
                  <p key={k} className="first-letter:uppercase">
                    {k} · {k==="cpu"?cpuLabel(Number(v)/1000):k==="memory"?memoryLabel(Number(v)*2**20):v}
                  </p>
                ))}
            </>
          )}
          {events.map(
            (e) =>
              e.revision &&
              op.commit_base && (
                <a
                  className="block text-primary underline"
                  key={e.id}
                  href={op.commit_base + e.revision}
                  target="_blank"
                  rel="noreferrer"
                >
                  Commit {e.revision}
                </a>
              ),
          )}
          {detailed && !service && (
            <>
              <h3 className="font-semibold">Recorded API calls</h3>
              {!events.some((e) => e.calls.length) && <p>No calls recorded.</p>}
              {events.map((e) =>
                e.calls.map((c, i) => (
                  <div className="rounded-md bg-muted p-2 font-mono text-xs" key={e.id + "-" + i}>
                    {c.method} {c.path} · {c.status || "No response"} · {c.ms} ms
                  </div>
                )),
              )}
            </>
          )}
        </TabsContent>
      </Tabs>
    </div>
  )
}
