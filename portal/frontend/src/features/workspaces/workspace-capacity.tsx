import { useEffect, useState } from "react"
import { Check, TriangleAlert } from "lucide-react"
import { ResourceLabel } from "@/components/common/resource-meter"
import { apiQuery } from "@/lib/api"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { amount } from "@/lib/quota"

import type { Draft, BudgetRow } from "./workspace-budget"

function Placement({ project, cpu, memory, gpu }: { project: string; cpu: number; memory: number; gpu: number }) {
  const path = `/projects/${encodeURIComponent(project)}/workspaces/capacity?cpu=${cpu}&memory=${memory}&gpu=${gpu}`
  const [debouncedPath, setDebouncedPath] = useState(path)
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedPath(path), 450)
    return () => clearTimeout(timer)
  }, [path])
  const valid =
    cpu >= 100 &&
    cpu <= 128000 &&
    memory >= 256 &&
    memory <= 1048576 &&
    Number.isInteger(gpu) &&
    gpu >= 0 &&
    gpu <= 16
  const query = useDashboardQuery({
    ...apiQuery<{ fits: boolean | null }>(debouncedPath),
    enabled: valid && debouncedPath === path,
  })
  if (!valid) return null
  if (debouncedPath !== path || query.isPending) return <p>Checking node capacity…</p>
  const fits = query.isError ? null : query.data?.fits
  return (
    <div className="space-y-1">
      {fits == null ? (
        <p>Node capacity unavailable. Placement will be checked at startup.</p>
      ) : fits ? (
        <p className="flex items-center gap-1">
          <Check className="size-4 shrink-0 text-success" />
          {gpu ? "CPU, memory and GPU" : "CPU and memory"} appear to fit on one node.
        </p>
      ) : (
        <p className="flex items-start gap-1 font-medium text-warning">
          <TriangleAlert className="size-4 shrink-0" />
          No single node currently has enough room. Choose a smaller size or expect a wait.
        </p>
      )}
    </div>
  )
}

export function WorkspaceCapacity({
  project,
  draft,
  rows,
  pending,
  editing,
}: {
  editing: boolean
  project: string
  draft: Draft
  rows: BudgetRow[]
  pending: boolean
}) {
  const blocked = rows.filter((r) => r.blocked)
  const visible = rows.filter(({ key, needed, left }) => {
    if (needed <= 0) return false
    if (key.startsWith("limits.")) {
      const request = rows.find((row) => row.key === key.slice("limits.".length))
      return left != null && (request?.left == null || left < request.left)
    }
    return left != null || !["pods", "persistentvolumeclaims"].includes(key)
  })
  const incomplete = visible.some((r) => r.left == null)
  return (
    <section aria-label="Project capacity" className="space-y-2 rounded-lg border bg-card p-3 text-xs">
      {pending ? (
        <p role="status">Checking project quota…</p>
      ) : blocked.length ? (
        <div role="alert" className="space-y-2">
          <strong className="text-destructive">Exceeds project quota</strong>
          <ul>
            {blocked.map((r) => (
              <li key={r.key}>
                {r.label} · Requested {amount(r.key, r.needed)} · Available {amount(r.key, r.left ?? null)}
              </li>
            ))}
          </ul>
          <p>
            {editing
              ? "Save settings now. Starting requires enough project quota."
              : "Reduce the workspace size or contact your administrator."}
          </p>
        </div>
      ) : (
        <>
          <table className="w-full text-right tabular-nums [overflow-wrap:anywhere]">
            <thead className="text-muted-foreground">
              <tr className="[&_th]:pb-1 [&_th]:font-medium">
                <th scope="col" className="text-left">
                  Resource
                </th>
                <th scope="col">Requested</th>
                <th scope="col" className="w-1/3">
                  {editing ? "Remaining after start" : "Remaining after creation"}
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => (
                <tr className="border-t [&>*]:py-1.5" key={r.key}>
                  <th scope="row" className="text-left">
                    <ResourceLabel resource={r.key}>{r.label}</ResourceLabel>
                  </th>
                  <td>{amount(r.key, r.needed)}</td>
                  <td className="font-medium">{r.left == null ? "—" : amount(r.key, r.left - r.needed)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div role="status" className="space-y-1 border-t pt-2">
            {incomplete ? (
              <p>Some quotas are unavailable. Kubernetes checks them at startup.</p>
            ) : (
              <p className="flex items-center gap-1">
                <Check className="size-4 shrink-0 text-success" />
                Within known project quotas
              </p>
            )}
            <Placement project={project} {...draft} />
          </div>
        </>
      )}
    </section>
  )
}
