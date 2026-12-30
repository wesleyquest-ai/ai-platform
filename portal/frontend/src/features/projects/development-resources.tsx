import { ResourceBar } from "@/components/common/resource-meter"
import { Link } from "react-router"
import { CopyButton } from "@/components/operations/copy-button"
import { useQuery } from "@tanstack/react-query"
import { sessionQuery } from "../auth/api"
import { hasWorkspaceRole } from "@/config/navigation"
import { workspaceQuery, type Workspace } from "../workspaces/api"
import { storageLabel, useStorageUsage } from "@/lib/storage-usage"
import { PodIssue } from "@/components/common/pod-issue"
import { EmptyState, QueryFeedback } from "@/components/common/feedback"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { PodLogs } from "@/components/logs/pod-logs"
import { quantity, quotaLabel } from "@/lib/quota"
import { apiQuery } from "@/lib/api"
import { cpuLabel, memoryLabel } from "@/lib/format-compute"
import { StatusBadge } from "@/components/common/status-badge"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { KubernetesProjectDetail } from "./api"

const columns = {
  workloads: ["kind", "name", "state"],
  storage: ["name", "status", "capacity", "used", "connections", "access_modes", "storage_class"],
  events: ["time", "type", "object", "reason"],
}

function DiskUsage({ used, capacity }: { used?: number; capacity: string }) {
  const requested = quantity(capacity)
  if (used == null || !requested || requested <= 0) return storageLabel(used)
  const percent = (used / requested) * 100
  return (
    <div className="min-w-28 space-y-1">
      <p className="tabular-nums">
        {storageLabel(used)} · {Math.round(percent)}%
      </p>
      <div className="flex">
        <ResourceBar
          resource="storage"
          percent={percent}
          label="Measured usage relative to PVC capacity"
          text={storageLabel(used) + " of " + storageLabel(requested)}
        />
      </div>
    </div>
  )
}

function Connections({ row, id, workspace }: { row: Record<string, string>; id: string; workspace?: Workspace }) {
  const pods = row.pods?.split(", ").filter(Boolean) ?? []
  return (
    <div className="max-w-xs whitespace-normal break-words">
      {workspace && (
        <Link className="text-primary underline" to={"/projects/" + id + "/workspaces?workspace=" + workspace.id}>
          {workspace.name} · {workspace.state}
        </Link>
      )}
      {!workspace && /^ws-[a-f0-9-]+$/.test(row.name) && <p>Private home</p>}
      {row.name === "project-storage" && <p>Project files</p>}
      {row.name === "shared-storage" && <p>Shared files</p>}
      {pods.length > 1 ? (
        <details>
          <summary className="cursor-pointer">{pods.length} pods</summary>
          {pods.map((p) => (
            <p key={p}>{p}</p>
          ))}
        </details>
      ) : (
        <p>{pods[0] ?? (row.pods === "" ? "No active pod" : "Unknown")}</p>
      )}
    </div>
  )
}

export function Inventory({
  id,
  section,
  production = false,
}: {
  id: string
  production?: boolean
  section: keyof typeof columns
}) {
  const user = useQuery(sessionQuery).data?.user
  const showHomes = section === "storage" && !production && hasWorkspaceRole(user, id)
  const homes = useDashboardQuery({
    ...workspaceQuery(id),
    enabled: showHomes,
    retry: false,
  })
  const byClaim = new Map(showHomes && !homes.isError ? homes.data?.items.map((w) => [w.id, w] as const) : [])
  const { data: usage, error, loading } = useStorageUsage(id, section === "storage" && !production)
  const query = useDashboardQuery({
    ...apiQuery<Record<string, string>[]>(
      `/projects/${id}/inventory/${section}${production ? "?environment=prod" : ""}`,
    ),
    queryKey: [production ? "production" : "development", id, section],
  })
  return (
    <>
      <QueryFeedback query={query} />
      {query.data?.length === 0 && <EmptyState message={`No ${section} found.`} />}
      {!!query.data?.length && (
        <Table aria-label={section}>
          <TableHeader>
            <TableRow>
              {columns[section].map((k) => (
                <TableHead key={k} className="capitalize">
                  {k === "capacity" ? "PVC capacity" : k.replace("_", " ")}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {query.data.map((row, i) => (
              <TableRow key={i}>
                {columns[section].map((k) => (
                  <TableCell key={k}>
                    {k === "connections" ? (
                      <Connections row={row} id={id} workspace={byClaim.get(row.name)} />
                    ) : k === "name" && section === "storage" ? (
                      <div className="flex items-center gap-1">
                        {row.name}
                        <CopyButton text={row.name} label="Copy claim name" />
                      </div>
                    ) : k === "used" ? (
                      <DiskUsage used={usage?.used?.[row.name]} capacity={row.capacity} />
                    ) : k === "capacity" && quantity(row[k]) != null ? (
                      quotaLabel("storage", quantity(row[k]))
                    ) : k === "time" && row[k] ? (
                      new Date(row[k]).toLocaleString()
                    ) : (
                      row[k]
                    )}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {(error || loading) && (
        <p role="status" className="text-xs text-muted-foreground">
          {loading ? "Loading disk usage…" : "Disk usage unavailable."}
        </p>
      )}
      {usage?.measured_at && (
        <p className="text-xs text-muted-foreground">
          Allocated on disk · {new Date(usage.measured_at * 1000).toLocaleString()} · NFS requests do not enforce
          disk limits.
        </p>
      )}
    </>
  )
}

function age(date: string | null) {
  if (!date) return "—"
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(date)) / 60000))
  return minutes < 60
    ? minutes + "m"
    : minutes < 1440
      ? Math.floor(minutes / 60) + "h"
      : Math.floor(minutes / 1440) + "d"
}

type Readings = Record<string, { cpu: number | null; memory: number | null }>
function priority(pod: KubernetesProjectDetail["pods"][number]) {
  if (pod.phase === "Failed" || pod.reason === "Unschedulable") return 0
  if (pod.phase === "Pending" || (pod.phase === "Running" && pod.ready < pod.total)) return 1
  return 2
}

export function Pods({ data, production = false }: { data: KubernetesProjectDetail; production?: boolean }) {
  const query = useDashboardQuery({
    ...apiQuery<Readings>(`/projects/${data.id}/pod-metrics${production ? "?environment=prod" : ""}`),
    queryKey: [production ? "production" : "development", data.id, "pod-metrics"],
    enabled: !!data.pods.length,
  })
  if (!data.pods.length) return <EmptyState message="No pods in this namespace." />
  return (
    <>
      {query.error && <QueryFeedback query={query} />}
      <Table aria-label={production ? "Production pods" : "Development pods"}>
        <TableHeader>
          <TableRow>
            {["Pod", "Logs", "Ready", "Phase", "Node", "CPU usage", "Memory usage", "Restarts", "Age"].map(
              (label) => (
                <TableHead key={label}>{label}</TableHead>
              ),
            )}
          </TableRow>
        </TableHeader>
        <TableBody>
          {[...data.pods]
            .sort((a, b) => priority(a) - priority(b))
            .map((pod) => {
              const m = query.data?.[pod.name]
              return (
                <TableRow key={pod.name}>
                  <TableCell className="min-w-44 max-w-80 whitespace-normal [overflow-wrap:anywhere]">
                    {pod.name}
                  </TableCell>
                  <TableCell>
                    <PodLogs project={data.id} pod={pod.name} production={production} />
                  </TableCell>
                  <TableCell>
                    {pod.ready} / {pod.total}
                  </TableCell>
                  <TableCell className="min-w-40 max-w-64 space-y-1 whitespace-normal">
                    <StatusBadge status={pod.phase} />
                    <PodIssue reason={pod.reason} />
                  </TableCell>
                  <TableCell>{pod.node_asset_id ?? pod.node_name ?? "Unassigned"}</TableCell>
                  <TableCell>{m?.cpu == null ? "—" : cpuLabel(m.cpu)}</TableCell>
                  <TableCell>{m?.memory == null ? "—" : memoryLabel(m.memory)}</TableCell>
                  <TableCell>{pod.restarts ?? "—"}</TableCell>
                  <TableCell title={pod.created_at ?? undefined}>{age(pod.created_at)}</TableCell>
                </TableRow>
              )
            })}
        </TableBody>
      </Table>
    </>
  )
}
