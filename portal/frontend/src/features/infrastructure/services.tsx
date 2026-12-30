import { Link } from "react-router"
import { ResourceHeader } from "@/components/common/page-toolbar"
import { CopyButton } from "@/components/operations/copy-button"
import { PageToolbar } from "@/components/common/page-toolbar"
import { EnvironmentBadge } from "@/components/common/environment-badge"
import { PortalRollout } from "./portal-rollout"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { apiQuery } from "@/lib/api"
import { RelativeTime } from "@/components/common/refresh"
import { compareValues } from "@/lib/list"
import { ResourceBar } from "@/components/common/resource-meter"
import { QueryFeedback } from "@/components/common/feedback"
import { Choice, SearchField, ClearFilters } from "@/components/common/filters"
import { MetricHelp } from "./metric-help"
import { useUrlFilter } from "@/hooks/use-url-filter"
import { useSearchParams } from "react-router"
import { ResourcePage, useResourceNavigation } from "@/components/common/resource-page"
import { SummaryCards } from "@/components/common/summary-cards"
import { ChevronRight, ExternalLink } from "lucide-react"
import { Card, CardDescription, CardTitle } from "@/components/ui/card"
import { UsageCharts } from "@/components/charts/usage-charts"
import { StatusBadge } from "@/components/common/status-badge"
import { percentage } from "@/lib/format-compute"
import type { InfrastructureSnapshot, NamespaceMetrics } from "./api"
import { platformServices, useServiceHistory } from "./platform"
import { metrics } from "./utilization"

function Meter({ row, metric }: { row: NamespaceMetrics; metric: (typeof metrics)[number] }) {
  const { key, title, format } = metric
  const used = row.usage[key]
  const requested = row.requests?.[key]
  const ratio = used != null && requested != null && requested > 0 ? (used / requested) * 100 : null
  return (
    <span className="grid min-w-0 gap-2">
      <span className="flex flex-wrap items-baseline justify-between gap-1">
        <span className="text-xs text-muted-foreground">{title}</span>
        <span className="font-medium">
          {used == null ? "No data" : format(used)}
          <span className="font-normal text-muted-foreground">
            {" "}
            / {requested == null ? "—" : format(requested)}
          </span>
        </span>
      </span>
      <span className="flex items-center gap-2">
        <span className="min-w-0 flex-1">
          {ratio != null && (
            <ResourceBar resource={key} percent={ratio} label={title + " usage over requests"} />
          )}
        </span>
        <span className="min-w-11 text-right text-xs text-muted-foreground">
          {ratio == null ? "—" : percentage(ratio)}
          {ratio != null && ratio > 100 && (
            <span className="block font-medium text-foreground">Above request</span>
          )}
        </span>
      </span>
    </span>
  )
}

function ServiceDetail({ row, dashboard }: { row: NamespaceMetrics; dashboard?: string | null }) {
  const history = useServiceHistory()
  const gitops = useDashboardQuery({
    ...apiQuery<
      Record<
        string,
        {
          name: string
          sync: string
          health: string
          revision?: string
          verification?: string
          started?: string
          checked?: string
          deployed?: string
          operation?: string
        }[]
      >
    >("/infrastructure/services/gitops"),
    staleTime: 30000,
    retry: false,
  })
  const apps = gitops.data?.[row.namespace]
  const rolling =
    !gitops.isError &&
    apps?.find(
      (a) =>
        a.operation === "Running" ||
        (a.health === "Progressing" && a.operation !== "Failed" && a.operation !== "Error"),
    )
  const delayed =
    !!rolling && !!rolling.started && gitops.dataUpdatedAt - Date.parse(rolling.started) >= 15 * 60 * 1000
  const points = history.data?.namespaces[row.namespace]?.map((p) => ({
    time: p.timestamp,
    cpu: p.cpu_cores,
    memory: p.memory_bytes,
  }))
  const link = dashboard ? new URL(dashboard) : null
  link?.searchParams.set("var-namespace", row.namespace)
  return (
    <div className="space-y-4 border-t pt-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">Usage · Last hour</h3>
        {link && (
          <a
            className="focus-ring inline-flex items-center gap-1 underline underline-offset-4"
            href={link.href}
            target="_blank"
            rel="noreferrer"
          >
            Open in Grafana <ExternalLink size={14} />
          </a>
        )}
      </div>
      <QueryFeedback query={history} />
      {history.data && (points ? <UsageCharts range="1h" points={points} /> : <p>History unavailable</p>)}
      <div className="flex flex-wrap gap-x-5 gap-y-1 border-t pt-3">
        <strong>Limits</strong>
        {metrics.map(({ key, title, format }) => {
          const value = row.limits?.[key]
          return (
            <span key={key}>
              {title} · {value == null ? "No data" : format(value)}
            </span>
          )
        })}
      </div>
      {(row.service === "portal" ||
        row.namespace.startsWith("portal-") ||
        row.pods?.some((p) => /^portal-(frontend|backend)-/.test(p.name))) && (
        <PortalRollout row={row} syncing={!!rolling} delayed={delayed} />
      )}
      <section className="space-y-2">
        <h3 className="font-medium">GitOps</h3>
        {gitops.isError ? (
          <p className="text-xs text-muted-foreground">GitOps status unavailable.</p>
        ) : gitops.isPending ? (
          "Loading…"
        ) : !apps?.length ? (
          <p className="text-xs text-muted-foreground">No matching application.</p>
        ) : (
          apps.map((a) => (
            <div key={a.name} className="flex flex-wrap items-center gap-3 rounded-md border bg-card p-3">
              <span className="mr-auto break-all">{a.name}</span>
              <StatusBadge status={a.sync} />
              <StatusBadge status={a.health} />
              {a.revision && (
                <code title={a.revision} className="text-xs">
                  {a.revision.slice(0, 12)}
                </code>
              )}
              {a.operation && ["Running", "Error", "Failed"].includes(a.operation) && (
                <StatusBadge status={a.operation} />
              )}
              {a.verification && (
                <span className="inline-flex items-center gap-1 text-xs">
                  Post-sync check <StatusBadge status={a.verification} />
                </span>
              )}
              {a.deployed && <RelativeTime prefix="Last sync " time={Date.parse(a.deployed)} />}
              {a.checked && <RelativeTime prefix="Checked " time={Date.parse(a.checked)} />}
            </div>
          ))
        )}
      </section>
      <section className="space-y-2">
        <h3 className="font-medium">Active pods</h3>
        {row.pods?.length ? (
          <ul className="max-h-64 divide-y overflow-auto rounded-md border bg-card">
            {row.pods.map((pod) => (
              <li key={pod.name} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <div className="grid min-w-0 gap-1 [overflow-wrap:anywhere]">
                  {pod.name}
                  {pod.images?.map((image) => (
                    <code className="text-xs text-muted-foreground" title={image} key={image}>
                      {image.replace(/([a-f0-9]{12})[a-f0-9]{28,52}$/, "$1…")}
                    </code>
                  ))}
                </div>
                <span className="flex items-center gap-2 text-xs text-muted-foreground">
                  {pod.restarts != null && (
                    <span className={pod.restarts ? "text-warning" : ""}>{pod.restarts} restarts</span>
                  )}
                  {pod.phase}
                  <StatusBadge status={pod.ready == null ? "Unknown" : pod.ready ? "Ready" : "Not Ready"} />
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">{row.pods ? "No active pods." : "Pod metrics unavailable."}</p>
        )}
      </section>
    </div>
  )
}

export function Services({ data }: { data: InfrastructureSnapshot }) {
  const services = platformServices(data)
  const { id, open, close } = useResourceNavigation("service", ["namespace"])
  const [params, reset] = useSearchParams()
  const [search, setSearch] = useUrlFilter("q")
  const [environment, setEnvironment] = useUrlFilter("env")
  const [filter, setFilter] = useUrlFilter("status", "all")
  const [sort, setSort] = useUrlFilter("sort", "attention")
  const term = search.trim().toLowerCase()
  const visible = services
    .filter(
      ({ row, status, env, members }) =>
        (!environment || environment === env) &&
        (filter === "all" || filter === status) &&
        [row.service?.replaceAll("-", " ") ?? "", ...members.map((r) => r.namespace)].some((text) =>
          text.toLowerCase().includes(term),
        ),
    )
    .sort(({ row: a,status:left }, { row: b,status:right }) => {
      if(sort==="attention"){
        const priority=["Needs attention","Unknown","Ready","Idle"]
        const diff=priority.indexOf(left)-priority.indexOf(right)
        if(diff)return diff
      }
      if (sort === "cpu_cores" || sort === "memory_bytes") {
        const diff = compareValues(a.usage[sort], b.usage[sort], true)
        if (diff) return diff
      }
      return (a.service ?? a.namespace).localeCompare(b.service ?? b.namespace)
    })
  const rows = visible.map((s) => s.row)
  if (id) {
    const service = services.find((s) => s.members.some((r) => r.namespace === id))
    const row =
      service?.members.find((r) => r.namespace === (params.get("namespace") ?? id)) ?? service?.members[0]
    return (
      <ResourcePage name="Service" back="Platform services" close={close}>
        {row && service ? (
          <>
            <ResourceHeader
              name={service.row.service ?? row.namespace}
              badge={<EnvironmentBadge environment={service.env} />}
              actions={<CopyButton text={row.namespace} label="Copy namespace" />}
            >
              {row.namespace}
            </ResourceHeader>
            <PageToolbar className="mt-3 text-sm">
              {service.members.length > 1 && (
                <Choice
                  label="Service namespace"
                  value={row.namespace}
                  options={service.members.map((r) => [r.namespace, r.namespace] as const)}
                  onChange={(namespace) => open(id, { namespace })}
                />
              )}
              <Link
                className="text-primary hover:underline"
                to={"/infrastructure/namespaces?namespace=" + row.namespace}
              >
                Namespace details
              </Link>
              {service.row.service === "airflow" && (
                <Link className="text-primary hover:underline" to="/applications#airflow">
                  Open application
                </Link>
              )}
            </PageToolbar>
            <div className="grid gap-4 py-4 @xl:grid-cols-2">
              {metrics.map((metric) => (
                <Meter key={metric.key} row={row} metric={metric} />
              ))}
            </div>
            <ServiceDetail row={row} dashboard={data.grafana_namespace_dashboard} />
          </>
        ) : (
          <p role="alert">Service unavailable.</p>
        )}
      </ResourcePage>
    )
  }
  if (!services.length)
    return (
      <Card className="p-5 text-sm shadow-none">
        {data.metrics_available === false
          ? "Service metrics unavailable."
          : "No platform namespaces registered."}
      </Card>
    )
  function measured(label: string, values: (number | null | undefined)[], format: (n: number) => string) {
    const known = values.filter((v) => v != null)
    const value = known.length ? format(known.reduce((a, b) => a + b, 0)) : null
    const note =
      known.length && known.length < rows.length
        ? `Partial · ${known.length}/${rows.length} services`
        : undefined
    return [label, value, false, note] as const
  }
  return (
    <div className="grid min-w-0 gap-4">
      <SummaryCards
        items={[
          ["Platform services", rows.length],
          ...metrics.map(({ key, title, format }) =>
            measured(
              title + " usage",
              rows.map((r) => r.usage[key]),
              format,
            ),
          ),
          measured(
            "Running pods",
            rows.map((r) => r.pods?.filter((p) => p.phase === "Running").length),
            String,
          ),
        ]}
      />
      <Card className="min-w-0 gap-0 divide-y overflow-hidden py-0 shadow-none">
        <div className="p-5">
          <CardTitle>
            <h2>Platform services</h2>
          </CardTitle>
          <CardDescription className="mt-1">Ready / active pods · Usage / requests</CardDescription>
          <PageToolbar className="mt-4">
            <SearchField label="Search services or namespaces" value={search} onChange={setSearch} />
            <Choice
              label="Environment"
              value={environment}
              onChange={setEnvironment}
              options={[
                ["", "All environments"],
                ["dev", "Development"],
                ["prod", "Production"],
                ["shared", "Shared"],
              ]}
            />
            <Choice
              label="Service status"
              value={filter}
              onChange={setFilter}
              options={[
                ["all", "All statuses"],
                ["Ready", "Ready"],
                ["Needs attention", "Needs attention"],
                ["Idle", "Idle"],
                ["Unknown", "Unknown"],
              ]}
            />
            <Choice
              label="Sort services"
              value={sort}
              onChange={setSort}
              options={[
                ["attention","Attention first"],
                ["name", "Name A–Z"],
                ["cpu_cores", "Highest CPU usage"],
                ["memory_bytes", "Highest memory usage"],
              ]}
            />
            {(search || environment || filter !== "all" || sort !== "attention") && (
              <ClearFilters clear={() => reset({})} />
            )}
          </PageToolbar>
          {rows.some((r) => r.pods == null || r.usage.cpu_cores == null || r.usage.memory_bytes == null) && (
            <details className="mt-3 text-xs">
              <summary className="cursor-pointer font-medium text-warning">Missing measurements</summary>
              {visible
                .flatMap((s) => s.members)
                .map((r) => {
                  const missing = [
                    ...metrics.filter((m) => r.usage[m.key] == null).map((m) => m.title),
                    ...(r.pods == null ? ["Pods"] : []),
                  ]
                  return missing.length ? (
                    <p key={r.namespace} className="mt-2 break-all">
                      {r.namespace} · {missing.join(", ")}
                    </p>
                  ) : null
                })}
              <p className="mt-2">
                Check active containers and kubelet metrics for resource usage. Check kube-state-metrics for
                pod status.
              </p>
            </details>
          )}
          {!data.service_labels_available && (
            <p className="mt-2 text-xs text-muted-foreground">
              Using configured namespaces. Service labels unavailable.
            </p>
          )}
        </div>
        {!visible.length && <p className="p-5 text-sm text-muted-foreground">No matching services.</p>}
        {visible.map(({ row, members, ready, count, status, env }) => {
          return (
            <div key={row.namespace} className="min-w-0">
              <button
                type="button"
                className="focus-ring grid w-full cursor-pointer items-center gap-4 p-5 text-left text-sm tabular-nums hover:bg-muted/40 @3xl/main:grid-cols-[1.3fr_1fr_1fr] @3xl/main:gap-8"
                data-resource-key={row.namespace}
                onClick={() => open(row.namespace)}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <ChevronRight size={16} aria-hidden className="shrink-0" />
                  <span className="grid min-w-0 flex-1 gap-1 [overflow-wrap:anywhere]">
                    <span className="font-semibold capitalize">
                      {(row.service ?? row.namespace).replaceAll("-", " ")}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {row.namespace}
                      {members.length > 1 && " +" + (members.length - 1)}{" "}
                      {env && <EnvironmentBadge environment={env} />}
                    </span>
                  </span>
                  <span className="grid justify-items-end gap-1">
                    <StatusBadge status={status} />
                    <span className="text-xs text-muted-foreground">
                      {count
                        ? `${row.pods?.some((p) => p.ready == null) ? "?" : ready} / ${count} pods`
                        : count === 0
                          ? "0 active pods"
                          : "No pod data"}
                    </span>
                  </span>
                </span>
                {metrics.map((metric) => (
                  <Meter key={metric.key} row={row} metric={metric} />
                ))}
              </button>
            </div>
          )
        })}
        <p className="px-5 py-3 text-xs text-muted-foreground">
          Usage can exceed requests.{" "}
          <MetricHelp label="How service usage is measured">
            CPU is averaged over 5 minutes. Memory shows the working set. A dash indicates a missing value or
            ratio.
          </MetricHelp>
        </p>
      </Card>
    </div>
  )
}
