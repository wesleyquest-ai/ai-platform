import { RuntimeFields, runtimeRows, payload, invalid } from "@/components/common/runtime-fields"
import { ServiceExposure, modeName } from "./service-exposure"
import { bounds, scale, toApi } from "@/lib/resource-units"
import { useState } from "react"
import { useMutation, useQuery } from "@tanstack/react-query"
import { apiQuery } from "@/lib/api"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet"
import { ErrorState, LoadingState } from "@/components/common/feedback"
import { sessionQuery } from "../auth/api"
import { useServiceProgress } from "./service-operations"
import type { Release } from "./deployments"

type Resources = { exposure: string; cpu: number; memory: number; replicas: number; readiness_path: string }
type Plan = {
  head: string
  uid: string
  production_uid: string | null
  application: string
  repository: string
  source: string | null
  port: number
  digest: string
  current: string | null
  initial: boolean
  resources: Resources
}

export function Promote({ row }: { row: Release }) {
  const user = useQuery(sessionQuery).data?.user
  const [open, setOpen] = useState(false)
  if (
    !row.managed ||
    !row.production_configured ||
    row.environment !== "dev" ||
    !(user?.admin || user?.roles[row.project] === "owner")
  )
    return null
  const reason = row.sync!=="Synced" ? "Wait for sync" : row.health!=="Healthy" ? "Service must be healthy" :
    !row.ready || row.ready!==row.desired ? "Waiting for ready pods" : ""
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        disabled={!!reason}
        onClick={() => setOpen(true)}
      >
        Promote
      </Button>
      {reason && <p className="mt-1 text-xs text-muted-foreground">{reason}</p>}
      {open && <Review row={row} close={() => setOpen(false)} />}
    </>
  )
}

function Review({ row, close }: { row: Release; close: () => void }) {
  const path = "/projects/" + row.project + "/promotions/" + row.service
  const plan = useQuery({
    ...apiQuery<Plan>(path),
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  })
  const progress = useServiceProgress()
  const [rows,setRows]=useState(()=>runtimeRows())
  const save = useMutation({
    retry: false,
    mutationFn: async ({ data, resources }: { data: Plan; resources: Resources }) => {
      const { head, uid, digest, production_uid, application } = data
      const response = await fetch("/api/v1" + path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          head,
          uid,
          digest,
          production_uid,
          confirmation: application,
          runtime: production_uid ? undefined : payload(rows),
        resources: production_uid ? null : resources,
        }),
      })
      const result = await response.json()
      if (!response.ok)
        throw new Error(typeof result.detail === "string" ? result.detail : "Check GitOps before retrying.")
      return result as { operation_id: string }
    },
    onSuccess: (result) => {
      close()
      progress(result)
    },
  })
  return (
    <Sheet
      open
      onOpenChange={(v) => {
        if (!v && !save.isPending) close()
      }}
    >
      <SheetContent
        className="w-full gap-5 overflow-y-auto p-6 text-sm sm:max-w-xl [overflow-wrap:anywhere]"
        showCloseButton={!save.isPending}
      >
        <SheetTitle>Promote to production</SheetTitle>
        <SheetDescription>
          {row.project} · {row.service} · Development to Production
        </SheetDescription>
        {plan.isFetching ? (
          <LoadingState />
        ) : plan.isError ? (
          <ErrorState error={plan.error} retry={() => void plan.refetch()} />
        ) : (
          plan.data && (
            <ReviewForm
              rows={rows} setRows={setRows}
              key={plan.data.head}
              data={plan.data}
              pending={save.isPending}
              submit={(resources) => save.mutate({ data: plan.data, resources })}
              error={save.error}
              close={close}
            />
          )
        )}
      </SheetContent>
    </Sheet>
  )
}

function ReviewForm({
  rows,setRows,
  data,
  pending,
  submit,
  error,
  close,
}: {
  rows: ReturnType<typeof runtimeRows>
  setRows: (rows:ReturnType<typeof runtimeRows>)=>void
  data: Plan
  pending: boolean
  submit: (r: Resources) => void
  error: Error | null
  close: () => void
}) {
  const [resources, setResources] = useState(data.resources)
  const [confirmed, setConfirmed] = useState(false)
  const first = !data.production_uid
  const same = !data.initial && data.current === data.digest
  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault()
        if (!invalid(rows) && confirmed && !pending && !same && !error) submit(resources)
      }}
    >
      <div className="space-y-2">
        <h3 className="font-semibold">
          {data.repository} · Port {data.port}
        </h3>
        {data.source && <p>{data.source}</p>}
        <p>Current production image</p>
        <code className="block rounded bg-muted p-2">{data.initial ? "Not deployed" : data.current}</code>
        <p>Ready development image</p>
        <code className="block rounded bg-muted p-2">{data.digest}</code>
      </div>
      {same ? (
        <p>Production already uses this digest.</p>
      ) : (
        <>
          <fieldset className="space-y-3 border-t pt-4" disabled={pending}>
            <h3 className="font-semibold">
              {first ? "First production rollout" : "Production settings stay unchanged"}
            </h3>
            {first && <>
              <p>Set production values here. Development variables and secrets are excluded.</p>
              <RuntimeFields rows={rows} change={value=>{setConfirmed(false);setRows(value)}}/>
            </>}
            {first ? <ServiceExposure value={resources.exposure??"internal"} onChange={exposure=>{
              setConfirmed(false)
              setResources({...resources,exposure})
            }}/> : <p>Service access · {modeName(resources.exposure)}</p>}
            {(["cpu", "memory", "replicas"] as const).map((k) => (
              <label className="flex items-center justify-between gap-2" key={k}>
                {{ cpu: "CPU per pod (cores)", memory: "Memory per pod (GiB)", replicas: "Replicas" }[k]}
                {first ? (
                  <Input
                    className="w-28"
                    type="number"
                    required
                    {...bounds(k,k==="memory"?16:1,k==="cpu"?100000:k==="memory"?1048576:100)}
                    defaultValue={resources[k]/scale(k)}
                    onChange={e=>{setConfirmed(false);setResources({...resources,[k]:toApi(k,e.target)})}}
                  />
                ) : (
                  <span>{resources[k]/scale(k)}</span>
                )}
              </label>
            ))}
            <label className="flex items-center justify-between gap-2">
              HTTP readiness path
              {first ? (
                <Input
                  className="w-44"
                  required
                  maxLength={128}
                  value={resources.readiness_path}
                  onChange={(e) => {setConfirmed(false);setResources({ ...resources, readiness_path: e.target.value })}}
                />
              ) : (
                <code>{resources.readiness_path}</code>
              )}
            </label>
            {first && (
              <p className="text-muted-foreground">
                Use an unauthenticated endpoint that returns HTTP 200 when ready. A failed probe blocks
                rollout.
              </p>
            )}
            <p>
              Including one temporary pod · {resources.replicas + 1} pods ·{" "}
              {(resources.replicas + 1) * resources.cpu / 1000} cores · {(resources.replicas + 1) * resources.memory / 1024} GiB
            </p>
            <label className="flex items-start gap-2 rounded-md border border-amber-500 p-3">
              <input
                type="checkbox"
                className="mt-1"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
              />
              Deploy this image to {data.application}{first && resources.exposure==="public" && " with unauthenticated external access"}
            </label>
          </fieldset>
          {error && (
            <p role="alert" className="text-destructive">
              {error.message}
            </p>
          )}
        </>
      )}
      <div className="flex gap-2">
        <Button type="button" variant="outline" disabled={pending} onClick={close}>
          {same ? "Close" : "Cancel"}
        </Button>
        {!same && (
          <Button disabled={!!invalid(rows)||!confirmed || pending || !!error}>
            {pending ? "Submitting…" : "Promote to production"}
          </Button>
        )}
      </div>
    </form>
  )
}
