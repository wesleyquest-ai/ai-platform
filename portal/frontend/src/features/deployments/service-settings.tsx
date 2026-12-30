import { cpuLabel, memoryLabel } from "@/lib/format-compute"
import {
  RuntimeFields,
  runtimeRows,
  payload,
  invalid,
  RuntimeReview,
  type Runtime,
} from "@/components/common/runtime-fields"
import { ServiceExposure, modeName } from "./service-exposure"
import { bounds, scale, toApi } from "@/lib/resource-units"
import {SubmissionWarning} from "@/components/operations/change-guidance"
import { EnvironmentBadge } from "@/components/common/environment-badge"
import { useServiceChange } from "./service-operations"
import {useRemovalSubmitted} from "@/components/common/resource-page"
import {Link} from "react-router"
import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { apiQuery, postApi } from "@/lib/api"
import { ErrorState, LoadingState } from "@/components/common/feedback"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { Release } from "./api"

type Resources = { cpu: number; memory: number; replicas: number }
type Plan = {
  runtime?: Runtime
  exposure: string
  head: string
  uid: string
  prune: boolean
  readiness_path?: string | null
  resources: Resources
}
type Action = "configure" | "delete"

const fields = [
  ["cpu", "CPU per pod (cores)", 1, 100000],
  ["memory", "Memory per pod (GiB)", 16, 1048576],
  ["replicas", "Replicas", 1, 100],
] as const

type DraftEvents = { edit: () => void; finish: () => void }

export function ServiceSettings({ row, ...events }: { row: Release } & DraftEvents) {
  const path = "/projects/" + row.project + "/services/" + row.environment + "/" + row.service + "/settings"
  const query = useQuery({ ...apiQuery<Plan>(path), staleTime: 0, retry: false, refetchOnWindowFocus: false })
  if (query.isPending || query.isFetching) return <LoadingState />
  if (query.isError) return <ErrorState error={query.error} retry={() => void query.refetch()} />
  return (
    <Editor
      {...events}
      key={query.data.head}
      row={row}
      plan={query.data}
      path={path}
      refresh={() => void query.refetch()}
    />
  )
}

function Editor({
  row,
  plan,
  path,
  refresh,
  edit,
  finish,
}: { row: Release; plan: Plan; path: string; refresh: () => void } & DraftEvents) {
  const [exposure, setExposure] = useState(plan.exposure ?? "internal")
  const [rows, setRows] = useState(() => runtimeRows(plan.runtime))
  const runtimeChanged = JSON.stringify(rows) !== JSON.stringify(runtimeRows(plan.runtime))
  const [draft, setDraft] = useState(plan.resources)
  const [action, setAction] = useState<Action>()
  const [confirmation, setConfirmation] = useState("")
  const deleting = action === "delete"
  const prod = row.environment === "prod"
  const [readiness, setReadiness] = useState(plan.readiness_path ?? "/")
  const probeChange = prod && plan.readiness_path !== undefined && readiness !== plan.readiness_path
  const changed =
    runtimeChanged ||
    exposure !== (plan.exposure ?? "internal") ||
    probeChange ||
    fields.some(([key]) => draft[key] !== plan.resources[key])
  const removalSubmitted=useRemovalSubmitted()
  const save = useServiceChange({
    stay:deleting,
    row,
    mutationFn: async () => {
      const response = await postApi(
        path,
        {
          runtime: deleting || !runtimeChanged ? undefined : payload(rows),
          action,
          head: plan.head,
          uid: plan.uid,
          confirmation,
          exposure: deleting ? undefined : exposure,
          readiness_path: prod && !deleting ? readiness : undefined,
          resources: deleting ? null : draft,
        },
        "Check GitOps before retrying.",
      )
      return response.json() as Promise<{ operation_id: string; revision: string; submitted: boolean }>
    },
    onSuccess: () => {
      finish()
      if(deleting)removalSubmitted()
      setRows([])
    },
  })
  if (save.data)
    return (
      <div role="status" className="space-y-3 rounded-md border p-4">
        <p>GitOps {save.data.revision.slice(0, 8)}</p>
        {deleting&&save.data.operation_id&&<Link className="underline" to={"/activity?operation="+encodeURIComponent(save.data.operation_id)}>View activity</Link>}
        <p>
          {deleting
            ? "Deletion submitted. Argo CD will remove this deployment and service."
            : save.data.submitted
              ? "Settings submitted. Check Overview for rollout status."
              : "Commit saved. Check Argo CD and use Deploy to retry sync."}
        </p>
      </div>
    )
  if (action)
    return (
      <div className="space-y-4">
        <h3 className="font-semibold">
          {deleting ? "Delete service" : "Review settings"} · {row.namespace}
        </h3>
        <div className="flex flex-wrap items-center gap-2"><EnvironmentBadge environment={row.environment} full/>{row.project} · {row.service}</div>
        {deleting ? (
          <div className="space-y-3 rounded-md border border-destructive p-4">
            <p>
              This removes the Argo CD application, Deployment, Pods and Service in {row.namespace}. Other
              environments and registry images are kept.
            </p>
            {row.ready!=null && <p>{row.ready} ready replicas will stop.</p>}
            {row.external_url && <p className="break-all">Endpoint removed · {row.external_url}</p>}
            <label className="block">
              Type <strong>{row.application}</strong> to confirm
              <Input
                className="mt-2"
                autoComplete="off"
                value={confirmation}
                onChange={(e) => setConfirmation(e.target.value)}
              />
            </label>
          </div>
        ) : (
          <>
            {fields.filter(([key])=>plan.resources[key]!==draft[key]).map(([key, label]) => (
              <div key={key} className="flex justify-between border-b pb-2">
                <span>{label}</span>
                <span>
                  {plan.resources[key] / scale(key)} → {draft[key] / scale(key)}
                </span>
              </div>
            ))}
            <RuntimeReview rows={rows} before={plan.runtime} />
            {plan.exposure!==exposure && <p>Service access · {modeName(plan.exposure)} → {modeName(exposure)}</p>}
            {prod && (
              <p>
                HTTP readiness · {plan.readiness_path ?? "TCP"} → {readiness}. One temporary pod is required.
              </p>
            )}
            <p>
              Requests and limits will match. Changing variables, secrets, CPU or memory restarts pods. A single
              replica may cause downtime.
            </p>
            {(prod || exposure === "public") && (
              <label className="flex items-start gap-2 rounded-md border border-warning p-3">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={confirmation === row.application}
                  onChange={(e) => setConfirmation(e.target.checked ? row.application : "")}
                />
                {exposure === "public" ? "Allow unauthenticated external access" : "Apply to production"} ·{" "}
                {row.application}
              </label>
            )}
          </>
        )}
        <SubmissionWarning error={save.error} resource="deployment" project={row.project}/>
        {save.error && (
          <p role="alert" className="text-destructive">
            {save.error.message}
          </p>
        )}
        <div className="flex gap-2">
          <Button
            variant="outline"
            disabled={save.isPending}
            onClick={() => {
              setAction(undefined)
              setConfirmation("")
              if (save.isError) refresh()
            }}
          >
            Back
          </Button>
          <Button
            variant={deleting ? "destructive" : "default"}
            disabled={
              save.isPending ||
              save.isError ||
              ((deleting || prod || exposure === "public") && confirmation !== row.application)
            }
            onClick={() => save.mutate()}
          >
            {save.isPending ? "Submitting…" : deleting ? "Confirm deletion" : "Apply settings"}
          </Button>
        </div>
      </div>
    )
  return (
    <div className="space-y-6">
      <form
        onChangeCapture={edit}
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault()
          setAction("configure")
        }}
      >
        <ServiceExposure
          value={exposure}
          onChange={(value) => {
            edit()
            setExposure(value)
          }}
        />
        <h3 className="font-semibold">Resources and replicas</h3>
        {fields.map(([key, label, min, max]) => (
          <label key={key} className="flex items-center justify-between gap-3">
            {label}
            <Input
              className="w-32"
              type="number"
              {...bounds(key, min, max)}
              required
              defaultValue={draft[key] / scale(key)}
              onChange={(e) => setDraft({ ...draft, [key]: toApi(key, e.target) })}
            />
          </label>
        ))}
        {prod && (
          <label className="flex items-center justify-between gap-2">
            HTTP readiness path
            <Input
              className="w-40"
              required
              maxLength={128}
              value={readiness}
              onChange={(e) => setReadiness(e.target.value)}
            />
          </label>
        )}
        {prod && plan.readiness_path === null && (
          <p>
            Saving enables rolling updates with one extra pod. Confirm that the readiness path returns HTTP 200.
          </p>
        )}
        <p className="text-muted-foreground">
          Total · {cpuLabel(draft.replicas*draft.cpu/1000)} · {memoryLabel(draft.replicas*draft.memory*2**20)}
        </p>
        <details className="space-y-3 rounded-lg border p-3" open={!!rows.length}>
          <summary className="cursor-pointer font-medium">Variables &amp; secrets · {rows.length}</summary>
          <RuntimeFields
            rows={rows}
            change={(value) => {
              edit()
              setRows(value)
            }}
          />
        </details>
        {row.sync !== "Synced" && <p role="status">Wait for GitOps to sync before reviewing settings.</p>}
        <Button
          disabled={
            !!invalid(rows) ||
            !changed ||
            row.sync !== "Synced" ||
            (row.health !== "Healthy" && !((probeChange || runtimeChanged) && row.health === "Degraded"))
          }
        >
          Review settings
        </Button>
      </form>
      <details className="space-y-3 border-t pt-4">
        <summary className="cursor-pointer font-medium text-destructive">Delete service</summary>
        <p>
          Remove {row.service} from {row.namespace}.
        </p>
        {!plan.prune && <p>Ask an administrator to check onprem-services sync and pruning.</p>}
        <Button variant="destructive" disabled={!plan.prune} onClick={() => setAction("delete")}>
          Delete service
        </Button>
      </details>
    </div>
  )
}
