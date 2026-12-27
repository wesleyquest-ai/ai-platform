import { useRecentResource } from "@/hooks/use-recent-resource"
import { Link } from "react-router"
import { useDraftGuard } from "@/components/common/unsaved-changes"
import { canManageServices, canOperateRelease } from "@/config/navigation"
import { useState } from "react"
import { ChevronDown, Settings } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { DeploymentDiagnosis, problemPod } from "./deployment-diagnosis"
import {
  failed,
  deploymentDetailsQuery,
  refreshInterval,
  type DeploymentDetailData as Detail,
  type Release,
} from "./api"

const date = (value?: string | null) => (value ? new Date(value).toLocaleString() : "—")
const content = "space-y-3 overflow-y-auto py-4 text-sm [overflow-wrap:anywhere]"

function ServiceAccess({ row }: { row: Detail }) {
  const endpoint = row.access
  const command = "curl " + endpoint?.url
  return (
    <>
      {row.managed && (
        <div className="space-y-2 border-b pb-4">
          <h3 className="font-semibold">Service access · {modeName(row.exposure)}</h3>
          {row.external_url ? (
            <div className="flex flex-wrap items-center gap-2">
              <a
                className="min-w-0 flex-1 break-all underline"
                href={row.external_url}
                target="_blank"
                rel="noopener noreferrer"
              >
                {row.external_url} ↗
              </a>
              <CopyButton text={row.external_url} label="Copy external URL" />
            </div>
          ) : (
            <p className="text-muted-foreground">No external endpoint configured.</p>
          )}
        </div>
      )}
      {!endpoint ? (
        <p className="text-muted-foreground">No internal HTTP endpoint. Check the service port.</p>
      ) : (
        <>
          <h3 className="font-semibold">Internal endpoint</h3>
          <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/40 p-3">
            <code className="min-w-0 flex-1 select-all break-all">{endpoint.url}</code>
            <CopyButton text={endpoint.url} label="Copy URL" />
          </div>
          <p className="text-muted-foreground">ClusterIP · HTTP · Port {endpoint.port}</p>
          <div className="space-y-3 border-t pt-4">
            <h3 className="font-semibold">Workspace access</h3>
            {row.environment === "prod" ? (
              <p>Production is isolated from development workspaces.</p>
            ) : !endpoint.workspace ? (
              <p>Workspace access is unavailable for this service. Check its pod label and network policies.</p>
            ) : (
              <>
                <p>
                  Run in a workspace in <strong>{row.namespace}</strong>.
                </p>
                {!row.ready && <p role="status">Waiting for a ready pod.</p>}
                <div className="flex flex-wrap items-center gap-2 rounded-md border p-3">
                  <code className="min-w-0 flex-1 select-all break-all">{command}</code>
                  <CopyButton text={command} label="Copy command" />
                </div>
              </>
            )}
          </div>
        </>
      )}
    </>
  )
}

export function DeploymentDetail({ release, initialTab }: { release: Release; initialTab: string | null }) {
  const guard = useDraftGuard()
  const [tab, setTab] = useState(initialTab === "logs" ? "Logs" : initialTab === "events" ? "Events" : "Overview")
  const [logPod, setLogPod] = useState<string>()
  const user = useQuery(sessionQuery).data?.user
  useRecentResource("deployment",release.application)
  const permitted = canOperateRelease(user, release.project, release.environment)
  const params = new URLSearchParams({ project: release.project, application: release.application })
  const query = useDashboardQuery({ ...deploymentDetailsQuery<Detail>(params), refetchInterval: refreshInterval })
  const row = query.data?.find((r) => r.application === release.application)
  const manage = row?.managed && canManageServices(user, release.project)
  const live = row?.rollout
  const pods = live?.pods.map((p) => p.name) ?? []
  const issue = problemPod(live?.pods)
  const previous = issue && (issue.reason === "CrashLoopBackOff" || issue.restarts > 0)
  const secondary = ["Resources", "Access", "Details"]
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
    <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden text-sm">
      {guard.prompt}
      <h2 className="flex flex-wrap items-center gap-2 break-all pr-20 text-lg font-semibold">
        {release.service} <EnvironmentBadge environment={release.environment} full />
      </h2>
      <p className="break-all text-muted-foreground">
        {release.project} · {image ? imageVersion(image) : "Pending image"}
      </p>
      <QueryFeedback query={query} />
      {query.data &&
        (!row ? (
          <p>This service is no longer listed. Refresh deployments to check the current state.</p>
        ) : (
          <Tabs value={active} onValueChange={show} activationMode="manual" className="min-h-0 flex-1">
            <div className="relative flex shrink-0 items-start gap-1 border-b py-1">
              <TabsList
                variant="line"
                aria-label="Deployment views"
                className="min-w-0 flex-1 flex-wrap justify-start gap-x-0 gap-y-2 p-0 group-data-[orientation=horizontal]/tabs:h-auto"
              >
                {[
                  "Overview",
                  ...(permitted ? ["Logs"] : []),
                  "Metrics",
                  "Events",
                  "History",
                  ...(secondary.includes(active) ? [active] : []),
                ].map((name) => (
                  <TabsTrigger
                    key={name}
                    value={name}
                    className="h-9 flex-none px-1.5 text-xs after:bg-primary data-[state=active]:text-primary"
                  >
                    {name}
                  </TabsTrigger>
                ))}
                {permitted && <span aria-hidden className="w-full min-[550px]:hidden" />}
                {manage && (
                  <TabsTrigger
                    value="Settings"
                    aria-label="Settings"
                    title="Settings"
                    className="h-8 flex-none px-2 text-xs min-[550px]:ml-auto"
                  >
                    <Settings />
                    <span className="min-[550px]:sr-only">Settings</span>
                  </TabsTrigger>
                )}
                {permitted && (
                  <TabsTrigger value="Deploy" className="h-8 flex-none px-1 text-xs">
                    <span className="rounded-md bg-primary px-3 py-2 text-primary-foreground">Deploy</span>
                  </TabsTrigger>
                )}
              </TabsList>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="sm" variant="ghost" aria-label="More" className="mt-0.5 px-1.5 text-xs">
                    <span className="max-[380px]:sr-only">More</span>
                    <ChevronDown />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem asChild>
                    <Link
                      to={
                        "/activity?" +
                        new URLSearchParams({
                          resource: "deployment",
                          project: release.project,
                          service: release.service,
                          environment: release.environment,
                        })
                      }
                    >
                      Activity
                    </Link>
                  </DropdownMenuItem>
                  {secondary.map((name) => (
                    <DropdownMenuItem key={name} onSelect={() => show(name)}>
                      {name}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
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
              {live ? (
                <div className="grid grid-cols-3 gap-2 rounded-lg border p-3">
                  {[
                    ["Ready", row.ready],
                    ["Updated", live.updated],
                    ["Available", live.available],
                  ].map(([label, value]) => (
                    <div key={label} className="text-xs text-muted-foreground">
                      {label}
                      <div className="mt-1 tabular-nums">
                        <strong className="text-lg text-foreground">{value ?? "—"}</strong> / {row.desired ?? "—"}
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
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => show("Resources")}>
                  Pod details
                </Button>
                <Button size="sm" variant="outline" onClick={() => show("History")}>
                  Image & history
                </Button>
              </div>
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
            {permitted && (
              <TabsContent value="Deploy" className={content}>
                <Promote row={row} />
                <ReleaseControls row={row} show={show} />
              </TabsContent>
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
