import { useState } from "react"
import { useMutation } from "@tanstack/react-query"
import { apiQuery, postApi } from "@/lib/api"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import type { Release } from "./api"

type Plan = {uid:string;rule:null|{
  generation:string;repository:string;tag:string;observed:string;status:string;checked_at:string
}}

export function DevelopmentDelivery({row}:{row:Release}) {
  const path="/projects/"+row.project+"/services/dev/"+row.service+"/delivery"
  const query=useDashboardQuery({...apiQuery<Plan>(path),retry:false})
  const [tag,setTag]=useState("dev")
  const save=useMutation({
    retry:false,
    mutationFn:async(plan:Plan)=>postApi(path,{uid:plan.uid,generation:plan.rule?.generation??null,tag:plan.rule?null:tag.trim()},"Could not update automatic deployment."),
    onSuccess:async()=>{await query.refetch()},
  })
  const plan=query.data
  const rule=plan?.rule
  return <section className="space-y-3 rounded-lg border p-4">
    <h3 className="font-semibold">Automatic development deployment · {plan?(rule?"On":"Off"):"—"}</h3>
    {rule?<div className="space-y-1">
      <p className="break-all font-mono text-xs">{rule.repository}:{rule.tag}</p>
      <p role="status">{rule.status} · {new Date(rule.checked_at).toLocaleString()}</p>
      <p className="text-xs text-muted-foreground">Last observed digest · {rule.observed.slice(7,19)}</p>
    </div>:plan && <label className="block">CI image tag
      <Input value={tag} onChange={e=>setTag(e.target.value)} maxLength={128} disabled={save.isPending}/></label>}
    <p className="text-xs text-muted-foreground">Only follow a tag published by trusted CI. The current tag is the baseline. Future digest changes deploy to development after a healthy sync. Checks run about once a minute. Rollback turns this off. Production still requires Promote.</p>
    {(query.error || save.error) && <p role="alert" className="text-destructive">{(query.error||save.error)?.message}</p>}
    {plan && <Button type="button" variant="outline" disabled={save.isPending || (!rule && !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}$/.test(tag.trim()))}
      onClick={()=>save.mutate(plan)}>{save.isPending?"Saving…":rule?"Disable auto deploy":"Verify tag and enable"}</Button>}
  </section>
}
