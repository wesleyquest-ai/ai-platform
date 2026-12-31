import { Activity } from "../activity/activity"
import { EnvironmentSummary } from "./environment-summary"
import { ResourceNavigation, Resources } from "./resources"
import { ProjectMenu, ProjectTabs } from "./project-navigation"
import { useProjectEnvironment } from "./environment"
import { hasWorkspaceRole, canManageServices, canOpenSection } from "@/config/navigation"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { Choice, environments } from "@/components/common/filters"
import { ProductionSetup, productionQuery } from "./production"
import { Workspaces } from "../workspaces/workspace-list"
import Pipelines from "../pipelines/pipeline-directory"
import { Deployments } from "../deployments/deployments"
import { QueryFeedback } from "@/components/common/feedback"
import { Favorite, usePreferences, useVisit, roleFor } from "./preferences"
import { RecentOperations } from "../activity/recent-operations"
import { SquareTerminal } from "lucide-react"
import { ProjectSettings } from "./project-manager"
import { ProjectRegistry } from "../registries/registries"
import { Members } from "./members"
import { sessionQuery } from "../auth/api"
import { Navigate, useLocation, useNavigate, useSearchParams } from "react-router"
import { Refresh } from "@/components/common/refresh"
import { Tabs, TabsContent } from "@/components/ui/tabs"
import { useQuery } from "@tanstack/react-query"
import { Badge } from "@/components/ui/badge"
import { PageHeading } from "@/components/common/page-heading"
import { Card, CardDescription, CardTitle } from "@/components/ui/card"
import type { KubernetesProjectDetail } from "./api"

export function LiveProjectDetail({ data, updated }: { data: KubernetesProjectDetail; updated: number }) {
  const navigate = useNavigate()
  const { pathname, hash } = useLocation()
  const [, , , section, child] = pathname.split("/")
  const tab = section || "overview"
  const [params, setParams] = useSearchParams()
  const { path, remember } = useProjectEnvironment()
  const prod = params.get("env") === "prod"
  const production = useDashboardQuery({
    ...productionQuery(data.id),
    enabled: tab === "overview" || tab === "deployments" || (tab === "resources" && prod),
  })
  const base = "/projects/" + encodeURIComponent(data.id)
  const session = useQuery(sessionQuery)
  const user = session.data?.user
  const canWork = hasWorkspaceRole(user, data.id)
  useVisit(data.id, user)
  const prefs = usePreferences()
  const info = prefs.data?.[data.id]
  const admin = session.data?.user?.admin
  const manager = canManageServices(user, data.id)
  const managing = tab === "members" || tab === "settings"
  if (tab === "integrations")
    return <Navigate replace to={{ pathname: base + "/settings", search: "?section=connections", hash }} />
  if (!session.isPending && (managing || tab === "workspaces") && !canOpenSection(user, data.id, tab))
    return <Navigate replace to={base} />
  if (["development", "production", "storage", "workloads"].includes(tab)) {
    const next = new URLSearchParams(params)
    const legacy = child || tab
    const dest =
      legacy === "development"
        ? canWork
          ? "workspaces"
          : "resources"
        : ["production", "deployments"].includes(legacy)
          ? "deployments"
          : "resources"
    if (dest !== "workspaces") next.set("env", tab === "production" ? "prod" : "dev")
    if (legacy === "storage" || legacy === "workloads") next.set("section", legacy)
    return <Navigate replace to={{ pathname: base + "/" + dest, search: next.toString() }} />
  }
  return (
    <>
      <PageHeading
        title={data.name ?? data.id}
        description={
          [data.name && data.name !== data.id && data.id, tab === "overview" && info?.description]
            .filter(Boolean)
            .join(" · ") || undefined
        }
        demo={false}
        action={
          <>
            <Favorite id={data.id} info={info} />
            <Refresh updated={updated} compact={manager} />
            {manager && <ProjectMenu base={base} admin={!!admin} section={tab} />}
          </>
        }
      />
      <Tabs
        value={tab}
        activationMode="manual"
        className="min-w-0 gap-4"
        onValueChange={(next) => navigate(path(data.id, next, params))}
      >
        <ProjectTabs section={tab} workspaces={canWork} />
        {managing && <h2 className="font-semibold capitalize">{tab}</h2>}
        <TabsContent value="activity" className="grid min-w-0 gap-4">
          <Activity scope={data.id} />
        </TabsContent>
        <TabsContent value="pipelines">
          <Pipelines key={data.id} project={data.id} />
        </TabsContent>
        {manager && (
          <TabsContent value="settings" className="grid min-w-0 gap-3">
            {admin && params.get("section") !== "connections" && (
              <ProjectRegistry key={data.id} project={data.id} />
            )}
            {(!params.has("section") || params.get("section") === "edit") && (
              <Card className="min-w-0 gap-4 p-5 shadow-none">
                <CardTitle>Project information</CardTitle>
                <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
                  {info?.description ||
                    (info
                      ? "No description provided."
                      : prefs.isPending
                        ? "Loading…"
                        : "Project information unavailable.")}
                </p>
                <dl className="grid grid-cols-2 gap-4 text-sm @2xl/main:grid-cols-4">
                  {[
                    ["Project ID", data.id],
                    ["My role", roleFor(user, data.id)],
                    ["Members", info?.members ?? "—"],
                    ["Created", info?.created_at ? new Date(info.created_at).toLocaleDateString() : "—"],
                  ].map(([label, value]) => (
                    <div key={label}>
                      <dt className="text-xs text-muted-foreground">{label}</dt>
                      <dd className="mt-1 break-all font-medium capitalize">
                        {label === "Project ID" ? <code className="normal-case">{value}</code> : value}
                      </dd>
                    </div>
                  ))}
                </dl>
              </Card>
            )}
            <ProjectSettings id={data.id} admin={!!admin} />
          </TabsContent>
        )}
        {manager && (
          <TabsContent value="members">
            <Members admin={!!admin} key={data.id} id={data.id} />
          </TabsContent>
        )}
        <TabsContent value="overview" className="grid min-w-0 gap-4 @2xl/main:grid-cols-2">
          <QueryFeedback query={production} />
          <EnvironmentSummary data={data} production={production.data} admin={!!admin} />
          {canWork && data.native_workspaces && <Workspaces project={data.id} compact resources={false} />}
          <RecentOperations project={data.id} />
        </TabsContent>
        {canWork && (
          <TabsContent value="workspaces">
            <Development data={data} />
          </TabsContent>
        )}
        <TabsContent value="deployments" className="grid min-w-0 gap-4">
          {production.error && <QueryFeedback query={production} />}
          {prod && production.data?.configured === false && <ProductionSetup id={data.id} admin={!!admin} />}
          <Deployments project={data.id} canRegister={!!manager} production={!!production.data?.configured} />
        </TabsContent>
        <TabsContent value="resources" className="grid min-w-0 grid-cols-1 gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <ResourceNavigation production={prod} />
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Choice
                label="Environment"
                options={environments}
                value={prod ? "prod" : "dev"}
                onChange={(env) => {
                  remember(data.id, env)
                  const next = new URLSearchParams(params)
                  next.set("env", env)
                  setParams(next)
                }}
              />
              <span className="text-sm text-muted-foreground">
                {prod ? production.data?.configured && production.data.namespace : data.namespace}
              </span>
            </div>
          </div>
          {prod && <QueryFeedback query={production} />}
          {!prod ? (
            <Resources key="dev" data={data} />
          ) : !production.data ? null : !production.data.configured ? (
            <ProductionSetup id={data.id} admin={!!admin} />
          ) : !production.data.pods || !production.data.quotas ? (
            <p role="status">Production resources unavailable.</p>
          ) : (
            <Resources
              key="prod"
              production
              data={{
                id: data.id,
                demo: false,
                namespace: production.data.namespace,
                pods: production.data.pods,
                quotas: production.data.quotas,
                status: production.data.status,
              }}
            />
          )}
        </TabsContent>
      </Tabs>
    </>
  )
}

function Development({ data }: { data: KubernetesProjectDetail }) {
  return (
    <>
      {data.native_workspaces && data.id && <Workspaces key={data.id} project={data.id} />}
      {!data.native_workspaces && (
        <Card className="flex-row flex-wrap items-center gap-3 p-5 shadow-none">
          <span className="rounded-lg bg-muted p-2.5">
            <SquareTerminal className="size-5" aria-hidden />
          </span>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle>
                <h2>Workspaces</h2>
              </CardTitle>
              <Badge variant="secondary">Not configured</Badge>
            </div>
            <CardDescription>Workspaces are not enabled for this project.</CardDescription>
          </div>
        </Card>
      )}
    </>
  )
}
