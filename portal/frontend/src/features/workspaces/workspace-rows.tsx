import { useQuery } from "@tanstack/react-query"
import { sessionQuery } from "../auth/api"
import { recentWorkspace } from "./use-workspace-change"
import { podSummary } from "@/components/common/pod-issue"
import { usePins, usePreference } from "@/hooks/use-preference"
import { RelativeTime } from "@/components/common/refresh"
import { Pin } from "@/components/common/pin"
import { compareValues } from "@/lib/list"
import { Fragment } from "react"
import { Link } from "react-router"
import { ArrowDown, ArrowUp, ArrowUpDown, CircleAlert } from "lucide-react"
import { StatusBadge } from "@/components/common/status-badge"
import { useWorkspaceSelection } from "./workspace-detail"
import { useMediaQuery } from "@/hooks/use-mobile"
import { cpuLabel, memoryLabel } from "@/lib/format-compute"
import { storageLabel } from "@/lib/storage-usage"
import { problemPod, workspaceIssue, type Workspace } from "./api"
import { WorkspaceActions } from "./workspace-actions"
import { WorkspaceInfo, WorkspaceStorageLink } from "./workspace-info"

type Props = {
  project: string
  items: Workspace[]
  compact: boolean
  featured: boolean
  gpu: boolean
  requested: boolean
  resources: boolean
  used?: Record<string, number>
  loading: boolean
}
const labels = {
  name: "Workspace",
  state: "Status",
  cpu: "CPU",
  memory: "Memory",
  gpu: "GPU",
  home: "Home requested",
  used: "Home used",
}
type Column = keyof typeof labels

export function WorkspaceRows({
  project,
  items,
  compact,
  featured,
  resources,
  gpu,
  requested,
  used,
  loading,
}: Props) {
  const desktop = useMediaQuery("(min-width: 1200px)") && !compact
  const { select } = useWorkspaceSelection()
  const { pins: pinned, toggle } = usePins("workspace-pins-" + project)
  const [saved, save] = usePreference("workspace-sort")
  const [column, direction] = saved.split("/")
  const sort = column in labels ? { key: column as Column, desc: direction === "desc" } : undefined
  const columns: Column[] = ["name", "state"]
  if (resources) {
    columns.push("cpu", "memory")
    if (gpu && items.some((w) => w.gpu)) columns.push("gpu")
    if (requested) columns.push("home")
    columns.push("used")
  }
  const active = sort && columns.includes(sort.key) ? sort : undefined
  function compare(a: Workspace, b: Workspace) {
    if (!active) return Number(workspaceIssue(b)) - Number(workspaceIssue(a))
    const { key, desc } = active
    const left = key === "used" ? used?.[a.id] : a[key]
    const right = key === "used" ? used?.[b.id] : b[key]
    return compareValues(left, right, desc)
  }
  const user = useQuery(sessionQuery).data?.user
  const last = compact && user ? recentWorkspace(user.id) : null
  const recent = (w: Workspace) => last === project + "/" + w.id
  const ordered = [...items].sort(
    (a, b) =>
      Number(recent(b)) - Number(recent(a)) ||
      Number(pinned.has(b.id)) - Number(pinned.has(a.id)) ||
      compare(a, b),
  )
  function name(w: Workspace) {
    const started = w.pods?.find((p) => p.started_at)?.started_at
    const path = "/projects/" + encodeURIComponent(project) + "/workspaces"
    return (
      <div className="min-w-0 space-y-1 text-left [overflow-wrap:anywhere]">
        {recent(w) && !featured && <span className="block text-xs text-muted-foreground">Recently opened</span>}
        {!compact && <Pin label={w.name} pinned={pinned.has(w.id)} toggle={() => toggle(w.id)} />}
        {compact ? (
          <Link className="focus-ring text-base font-semibold hover:underline" to={path+"?"+new URLSearchParams({workspace:w.id})}>
            {w.name}
          </Link>
        ) : (
          <button
            className="focus-ring text-left font-semibold hover:text-primary hover:underline" data-resource-key={project+"/"+w.id}
            onClick={() => select(project, w.id)}
          >
            {w.name}
          </button>
        )}
        <p className="truncate text-xs font-normal text-muted-foreground">
          {featured && project + " · "}
          {w.image.split("/").pop()?.split("@")[0]}
        </p>
        {started && <RelativeTime prefix="Started " time={Date.parse(started)} />}
      </div>
    )
  }
  function info(w: Workspace, detail = false) {
    return (
      <WorkspaceInfo
        workspace={w}
        project={project}
        compact={compact}
        resources={resources}
        gpu={gpu}
        requested={requested}
        detail={detail}
        used={used?.[w.id]}
        loading={loading}
      />
    )
  }
  return (
    <>
      {desktop ? (
        <div className="overflow-x-auto">
          <table className="w-full table-fixed text-left text-sm" aria-label={project + " workspaces"}>
            <thead className="border-b bg-muted/50 text-xs text-muted-foreground">
              <tr>
                {columns.map((key) => {
                  const sorted = active?.key === key
                  const Icon = sorted ? (active.desc ? ArrowDown : ArrowUp) : ArrowUpDown
                  return (
                    <th
                      key={key}
                      scope="col"
                      className={key === "name" ? "w-[22%]" : ""}
                      aria-sort={sorted ? (active.desc ? "descending" : "ascending") : undefined}
                    >
                      <button
                        className="focus-ring flex min-h-11 items-center gap-1 px-2 text-left font-medium hover:text-primary"
                        onClick={() => save(sorted && active.desc ? "" : key + (sorted ? "/desc" : "/asc"))}
                      >
                        {labels[key]}
                        <Icon className="size-3 shrink-0" />
                      </button>
                    </th>
                  )
                })}
                <th className="w-44 px-2 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {ordered.map((w) => {
                const issue = workspaceIssue(w)
                const pod = problemPod(w)
                const values = {
                  name: name(w),
                  state: <StatusBadge status={w.state} />,
                  cpu: cpuLabel(w.cpu / 1000),
                  memory: memoryLabel(w.memory * 2 ** 20),
                  gpu: w.gpu || "—",
                  home: storageLabel(w.home * 2 ** 30),
                  used: loading ? "Loading…" : storageLabel(used?.[w.id]),
                }
                return (
                  <Fragment key={w.id}>
                    <tr
                      className={
                        "border-b hover:bg-muted/40 focus-within:bg-muted/40 " +
                        (issue ? "bg-destructive-subtle/40 " : "")
                      }
                      onClick={(event) => {
                        if (
                          !(event.target instanceof Element) ||
                          !event.target.closest("td[data-detail]") ||
                          window.getSelection()?.toString()
                        )
                          return
                        if (!event.target.closest("button")) select(project, w.id)
                      }}
                    >
                      {columns.map((key) => (
                        <td key={key} data-detail className="cursor-pointer px-2 py-3 tabular-nums">
                          {values[key]}
                        </td>
                      ))}
                      <td className="px-2 py-3">
                        <WorkspaceActions project={project} workspace={w} />
                      </td>
                    </tr>
                    {issue && (
                      <tr className="border-b bg-destructive-subtle/40">
                        <td colSpan={columns.length + 1} className="p-2">
                          <div className="flex items-center gap-2 text-xs font-medium text-destructive">
                            <CircleAlert className="size-4" />
                            {pod?.reason
                              ? (podSummary(pod.reason, pod.causes) ?? pod.reason)
                              : pod?.delayed
                                ? "Pending for at least 5 minutes"
                                : w.state}
                            <WorkspaceStorageLink project={project} workspace={w} />
                            <button className="focus-ring min-h-8 underline" onClick={() => select(project, w.id)}>
                              Troubleshoot
                            </button>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      ) : (
        ordered.map((w) => (
          <div key={w.id} className="flex flex-wrap items-center gap-2 border-t pt-4 text-sm">
            <div className="mr-auto flex min-w-0 max-w-full items-start gap-2">
              {name(w)}
              <StatusBadge status={w.state} />
            </div>
            <WorkspaceActions project={project} workspace={w} compact={compact} featured={featured} />
            {info(w)}
          </div>
        ))
      )}
    </>
  )
}
