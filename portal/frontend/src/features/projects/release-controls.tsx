import { useServiceProgress } from "./service-operations"
import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { runningRefreshMs } from "@/components/operations/api"
import { apiQuery } from "@/lib/api"
import { ErrorState, LoadingState } from "@/components/common/feedback"
import { Button } from "@/components/ui/button"
import { ImagePicker, type ImageChoice } from "./image-picker"
import type { Release } from "./deployments"

type Plan = {
  uid: string
  head: string
  current: string
  repository: string
  configured: boolean
  initial: boolean
  busy: boolean
  retry: boolean
  history: {
    id: number
    requested_at: string
    username: string
    action: string
    revision: string
    previous_image: string
    target_image: string
    submitted: boolean
  }[]
}
type Action = "deploy" | "rollback" | "retry"

export function ReleaseControls({ row }: { row: Release }) {
  const path = "/projects/" + row.project + "/releases/" + row.environment + "/" + row.service
  const query = useQuery({
    ...apiQuery<Plan>(path), staleTime: 0, retry: false, refetchOnWindowFocus: false,
    refetchInterval: q => q.state.data?.busy && !q.state.error ? runningRefreshMs : false,
  })
  const progress=useServiceProgress()
  const client = useQueryClient()
  const [image,setImage]=useState<ImageChoice>({digest:""})
  const {digest}=image
  const [review, setReview] = useState<{ plan: Plan; target: string; action: Action }>()
  const [confirm, setConfirm] = useState(false)
  const production = row.environment === "prod"
  const change = useMutation({
    retry: false,
    mutationFn: async () => {
      if (!review || (production && !confirm)) throw new Error("Review the target environment.")
      const { plan, target, action } = review
      const response = await fetch("/api/v1" + path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action, target, tag: action==="deploy" && !plan.initial ? image.tag : undefined, current: plan.current, head: plan.head, uid: plan.uid,
          confirmation: production ? row.application : "",
        }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(typeof result.detail === "string" ? result.detail : "Check GitOps before retrying.")
      return result as {operation_id:string;revision:string; submitted: boolean }
    },
    onSuccess:(result)=>{
      progress(result)
      setReview(undefined)
      setImage({digest:""})
      void client.invalidateQueries({ predicate: q => String(q.queryKey[0]).startsWith("/deployments") })
      void client.invalidateQueries({ queryKey: [path] })
    },
  })
  const plan = query.data
  function select(target: string, action: Action) {
    if (!plan) return
    change.reset()
    setConfirm(false)
    setReview({ plan, target, action })
  }
  if (query.isPending) return <LoadingState/>
  return <div className="space-y-4">
    {change.data && <p role="status" className="rounded-md border p-3">
      GitOps {change.data.revision.slice(0,8)} · {change.data.submitted
        ? "Submitted. Check Overview for rollout status."
        : "Commit saved. Sync unconfirmed. Check Argo CD before retrying."}
    </p>}
    {change.isError && <p role="alert" className="text-destructive">{change.error.message}</p>}
    {query.isError ? <ErrorState error={query.error} retry={()=>void query.refetch()}/> :
      review ? <div className="space-y-3">
        <h3 className="font-semibold">{review.action==="rollback"?"Roll back":review.action==="retry"?"Retry sync":"Deploy"} · {row.namespace}</h3>
        <p>{review.plan.repository}</p>
        {review.action==="deploy" && image.tag && <p className="break-all">Tag · {image.tag}</p>}
        <p>Current GitOps image <code className="block">{review.plan.current}</code></p>
        <p>Target image <code className="block">{review.target}</code></p>
        <p>Replicas · {row.desired ?? "—"}</p>
        {production && <label className="flex items-start gap-2 rounded-md border border-amber-500 p-3">
          <input className="mt-1" type="checkbox" checked={confirm} onChange={e=>setConfirm(e.target.checked)}/>
          Apply this change to production · {row.application}
        </label>}
        <div className="flex gap-2">
          <Button variant="outline" disabled={change.isPending} onClick={()=>{setReview(undefined);change.reset();void query.refetch()}}>Cancel</Button>
          <Button disabled={change.isPending || change.isError || (production && !confirm)}
            onClick={()=>change.mutate()}>{change.isPending?"Submitting…":review.action==="rollback"?"Roll back":review.action==="retry"?"Retry sync":"Deploy"}</Button>
        </div>
      </div> : plan && <>
        <div className="flex items-center justify-between"><h3 className="font-medium">GitOps image</h3>
          <Button size="sm" variant="outline" disabled={query.isFetching} onClick={()=>void query.refetch()}>Refresh</Button></div>
        <code className="block">{plan.repository}@{plan.current}</code>
        {plan.busy ? <p role="status">Sync in progress. View Overview or Events for details.</p> :
          !plan.configured ? <p role="status">Manual sync is not configured. Contact a platform administrator.</p> :
          plan.initial ? <Button onClick={()=>select(plan.current,"deploy")}>Review first deployment</Button> :
          plan.retry ? <Button onClick={()=>select(plan.current,"retry")}>Review sync retry</Button> :
          <div className="space-y-2">
            <ImagePicker key={plan.repository} project={row.project} env={row.environment} repository={plan.repository}
              current={plan.current} value={image} select={setImage}/>
            <Button disabled={query.isFetching || digest===plan.current || !/^sha256:[0-9a-f]{64}$/.test(digest)}
              onClick={()=>select(digest,"deploy")}>Review deployment</Button>
          </div>}
        <h3 className="font-medium">Portal release history</h3>
        {!plan.history.length && <p>No Portal deployments recorded yet.</p>}
        {plan.history.map(h=>{
          const previous=h.previous_image.split("@")[1]
          return <div key={h.id} className="space-y-2 border-t pt-3">
            <p>{h.username} · {new Date(h.requested_at).toLocaleString()} · {h.action}</p>
            <p>{h.submitted?"Submitted":"Sync unconfirmed"} · GitOps <code title={h.revision}>{h.revision.slice(0,8)}</code></p>
            {h.previous_image!==h.target_image && <code className="block text-xs">From {h.previous_image}</code>}
            <code className="block text-xs">To {h.target_image}</code>
            {!plan.busy && plan.configured && !plan.retry && h.previous_image!==h.target_image && h.previous_image===plan.repository+"@"+previous && previous!==plan.current &&
              <Button variant="outline" size="sm" onClick={()=>select(previous,"rollback")}>Review rollback</Button>}
          </div>
        })}
      </>}
  </div>
}
