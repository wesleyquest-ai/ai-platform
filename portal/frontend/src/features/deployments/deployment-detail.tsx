import { Button } from "@/components/ui/button"
import { ServiceAccess } from "./service-access"
import { ResourceHeader } from "@/components/common/page-toolbar"
import { ViewTabs } from "@/components/common/view-tabs"
import { useDetailTab } from "@/hooks/use-detail-tab"
import { useRecentResource } from "@/hooks/use-recent-resource"
import { WorkloadActions } from "@/components/common/workload-actions"
import { useDraftGuard } from "@/components/common/unsaved-changes"
import { canManageServices, canOperateRelease } from "@/config/navigation"
import { useState } from "react"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { EnvironmentBadge } from "@/components/common/environment-badge"
import { RelativeTime } from "@/components/common/refresh"
import { imageVersion } from "./release-status"
import { Promote } from "./promotion"
import { DeploymentResources, DeploymentEvents } from "./deployment-resources"
import { DeploymentChanges } from "./deployment-changes"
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
import { Tabs, TabsContent, TabsTrigger } from "@/components/ui/tabs"
import { DeploymentDiagnosis, problemPod } from "./deployment-diagnosis"
import {
  failed,
  deploymentDetailsQuery,
  refreshInterval,
  type DeploymentDetailData as Detail,
  type Release,
} from "./api"

const date = (value?: string | null) => (value ? new Date(value).toLocaleString() : "—")
const content = "space-y-3 py-4 text-sm [overflow-wrap:anywhere]"

export function DeploymentDetail({ release }: { release: Release }) {
  const guard = useDraftGuard()
  const [tab, setTab] = useDetailTab([
    "Logs",
    "Events",
    "Metrics",
    "History",
    "Resources",
    "Access",
    "Details",
    "Settings",
    "Deploy",
  ])
  const [logPod, setLogPod] = useState<string>()
  const user = useQuery(sessionQuery).data?.user
  useRecentResource("deployment", release.application)
  const permitted = canOperateRelease(user, release.project, release.environment)
  const params = new URLSearchParams({ project: release.project, application: release.application })
  const query = useDashboardQuery({
    ...deploymentDetailsQuery<Detail>(params),
    refetchInterval: refreshInterval,
  })
  const row = query.data?.find((r) => r.application === release.application)
  const manage = row?.managed && canManageServices(user, release.project)
  const live = row?.rollout
  const pods = live?.pods.map((p) => p.name) ?? []
  const issue = problemPod(live?.pods)
  const previous = issue && (issue.reason === "CrashLoopBackOff" || issue.restarts > 0)
  const secondary = ["Metrics", "Events", "Access", "Details"]
  function show(value: string) {
    guard.request(() => {
      setLogPod(undefined)
      setTab(value)
    })
  }
  const active =
    (tab === "Settings" && !manage) || (["Deploy", "Logs"].includes(tab) && !permitted) ? "Overview" : tab
  const image = (row ?? release).images[0]
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 text-sm">
      {guard.prompt}
      <ResourceHeader
        name={release.service}
        badge={<EnvironmentBadge environment={release.environment} full />}
        actions={<CopyButton text={release.namespace} label="Copy namespace" />}
      >
        {release.project} · {image ? imageVersion(image) : "Pending image"}
      </ResourceHeader>
      <QueryFeedback query={query} />
      {query.data &&
        (!row ? (
          <p>This service is no longer listed. Refresh deployments to check the current state.</p>
        ) : (
          <Tabs value={active} onValueChange={show} activationMode="manual" className="min-h-0 flex-1">
            <div className="relative flex min-w-0 shrink-0 items-center gap-1">
              <div className="min-w-0 flex-1">
                <ViewTabs label="Deployment views" value={active}>
                  {[
                    "Overview",
                    "History",
                    "Resources",
                    ...(permitted ? ["Logs"] : []),
                    ...(manage ? ["Settings"] : []),
                    ...(secondary.includes(active) ? [active] : []),
                  ].map((name) => (
                    <TabsTrigger key={name} value={name}>
                      {name === "History" ? "Releases" : name === "Resources" ? "Pods" : name}
                    </TabsTrigger>
                  ))}
                </ViewTabs>
              </div>
              {permitted && (
                <Button
                  size="sm"
                  aria-pressed={active === "Deploy"}
                  onClick={() => show(active === "Deploy" ? "Overview" : "Deploy")}
                >
                  {active === "Deploy" ? "Back to overview" : "Deploy"}
                </Button>
              )}
              <WorkloadActions
                activity={
                  "/activity?" +
                  new URLSearchParams({
                    resource: "deployment",
                    project: release.project,
                    service: release.service,
                    environment: release.environment,
                  })
                }
              >
                {secondary.map((name) => (
                  <DropdownMenuItem key={name} onSelect={() => show(name)}>
                    {name}
                  </DropdownMenuItem>
                ))}
              </WorkloadActions>
            </div>
            <TabsContent value="Overview" className={content}>
              <DeploymentDiagnosis
                row={row}
                issue={issue}
                previous={!!previous}
                viewLogs={
                  permitted && pods.length
                    ? () => {
                        setLogPod(issue?.name)
                        setTab("Logs")
                      }
                    : undefined
                }
                viewEvents={() => show("Events")}
                viewMetrics={() => show("Metrics")}
              />
              {live &&
              row.desired != null &&
              row.ready === row.desired &&
              live.updated === row.desired &&
              live.available === row.desired ? (
                <p className="rounded-lg border px-4 py-3 font-medium tabular-nums">
                  {row.ready}/{row.desired} ready
                </p>
              ) : live ? (
                <div className="grid grid-cols-3 gap-2 rounded-lg border p-3">
                  {[
                    ["Ready", row.ready],
                    ["Updated", live.updated],
                    ["Available", live.available],
                  ].map(([label, value]) => (
                    <div key={label} className="text-xs text-muted-foreground">
                      {label}
                      <div className="mt-1 tabular-nums">
                        <strong className="text-lg text-foreground">{value ?? "—"}</strong> /{" "}
                        {row.desired ?? "—"}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-muted-foreground">No matching Deployment reported.</p>
              )}
              <dl className="divide-y [&>div]:flex [&>div]:flex-wrap [&>div]:justify-between [&>div]:gap-2 [&>div]:py-2.5 [&_dt]:text-muted-foreground">
                {(failed(row) || row.sync !== "Synced") && (
                  <div>
                    <dt>Service health</dt>
                    <dd>{row.health}</dd>
                  </div>
                )}
                <div>
                  <dt>GitOps sync</dt>
                  <dd>
                    {row.sync}
                    {row.operation && (
                      <span className={failed(row) ? "text-destructive" : ""}> · {row.operation}</span>
                    )}
                  </dd>
                </div>
                {row.history[0]?.deployed && (
                  <div>
                    <dt>Deployed</dt>
                    <dd>
                      <RelativeTime time={Date.parse(row.history[0].deployed)} />
                    </dd>
                  </div>
                )}
                <div>
                  <dt>Access</dt>
                  <dd>
                    <button className="text-primary underline" onClick={() => show("Access")}>
                      {row.exposure ? modeName(row.exposure) : "View access"}
                    </button>
                  </dd>
                </div>
              </dl>
              <RelativeTime time={query.dataUpdatedAt} prefix="Updated " />
            </TabsContent>
            {permitted && (
              <TabsContent value="Logs" className="flex min-h-0 flex-col gap-3 overflow-y-auto py-3 text-sm">
                <ServiceLogs
                  row={row}
                  pods={pods}
                  initialPod={logPod}
                  previous={!!logPod && issue?.name === logPod && !!previous}
                />
              </TabsContent>
            )}
            <TabsContent value="Metrics" className={content}>
              <ServiceMetrics row={row} pods={pods} />
            </TabsContent>
            <TabsContent value="Events" className={content}>
              <DeploymentEvents row={row} />
            </TabsContent>
            <TabsContent value="Resources" className={content}>
              <DeploymentResources row={row} permitted={permitted} />
            </TabsContent>
            <TabsContent value="Access" className={content}>
              <ServiceAccess row={row} />
            </TabsContent>
            {manage && (
              <TabsContent value="Settings" className={content}>
                {row.environment === "dev" && <DevelopmentDelivery row={row} />}
                <ServiceSettings row={row} edit={guard.edit} finish={guard.finish} />
              </TabsContent>
            )}
            {permitted && active === "Deploy" && (
              <section aria-label="Deploy" className={content}>
                <Promote row={row} />
                <ReleaseControls row={row} show={show} />
              </section>
            )}
            <TabsContent value="History" className={content}>
              <div className="rounded-lg border p-3">
                <h3 className="font-medium">Current images</h3>
                {!row.images.length && <p>No image reported.</p>}
                {row.images.map((image) => (
                  <div className="flex items-center gap-2" key={image}>
                    <code className="min-w-0 break-all text-xs">{image}</code>
                    <CopyButton text={image} label="Copy image" />
                  </div>
                ))}
              </div>
              {permitted && row.managed ? (
                <ReleaseControls row={row} show={show} history />
              ) : (
                <DeploymentChanges row={row} logs={permitted} show={show} />
              )}
            </TabsContent>
            <TabsContent value="Details" className={content}>
              <p>
                Namespace · <code>{row.namespace}</code>
              </p>
              <p>
                Application · <code>{row.application}</code>
              </p>
              <p>Started · {date(row.started)}</p>
              {row.finished && <p>Finished · {date(row.finished)}</p>}
              {row.source_repository && (
                <p>
                  Source repository · <code>{row.source_repository}</code>
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                Compared GitOps revision · <code>{row.revision ?? "—"}</code>
                {row.revision && <CopyButton key={row.revision} text={row.revision} label="Copy revision" />}
              </div>
              <h3 className="font-medium">Container images</h3>
              {!row.images.length && <p>No image reported.</p>}
              {row.images.map((image) => (
                <div key={image} className="flex flex-wrap items-center gap-2">
                  <code className="min-w-0 flex-1 break-all">{image}</code>
                  <CopyButton text={image} label="Copy image" />
                </div>
              ))}
            </TabsContent>
          </Tabs>
        ))}
    </div>
  )
}
