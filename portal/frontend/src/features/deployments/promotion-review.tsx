import { cpuLabel, memoryLabel } from "@/lib/format-compute"
import { RuntimeFields, type runtimeRows, invalid } from "@/components/common/runtime-fields"
import { ServiceExposure, modeName } from "./service-exposure"
import { bounds, scale, toApi } from "@/lib/resource-units"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

export type Resources = { exposure: string; cpu: number; memory: number; replicas: number; readiness_path: string }
export type Plan = {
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

export function ReviewForm({
  rows,setRows,edit,
  data,
  pending,
  submit,
  error,
  close,
}: {
  edit: () => void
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
  function totals(r:Resources,count=r.replicas) {
    return [count+" pods",cpuLabel(count*r.cpu/1000),memoryLabel(count*r.memory*2**20)].join(" · ")
  }
  const same = !data.initial && data.current === data.digest
  return (
    <form onChangeCapture={edit}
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
        <div className="space-y-2 rounded-lg border border-environment-prod/40 bg-environment-prod-subtle p-3">
          <p className="font-medium text-environment-prod">Production change</p>
          <p>Current production image</p>
          <code className="block break-all text-xs">{data.initial ? "Not deployed" : data.current}</code>
          <p>Ready development image</p>
          <code className="block break-all text-xs">{data.digest}</code>
        </div>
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
            {first ? <ServiceExposure value={resources.exposure??"internal"} onChange={exposure=>{edit();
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
            <div className="space-y-1 rounded-lg bg-muted p-3 tabular-nums">
              <p>Before · {first?"Not deployed":totals(data.resources)}</p>
              <p>After · {totals(resources)}</p>
              <p>Including one temporary pod · {totals(resources,resources.replicas+1)}</p>
            </div>
            <label className="flex items-start gap-2 rounded-md border border-warning p-3">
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
