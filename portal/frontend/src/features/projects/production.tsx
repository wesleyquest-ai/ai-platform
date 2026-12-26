import { ArrowRight } from "lucide-react"
import { Link } from "react-router"
import { apiQuery } from "@/lib/api"
import { Card, CardTitle, CardDescription } from "@/components/ui/card"
import { StatusBadge } from "@/components/common/status-badge"

import type { KubernetesProjectDetail } from "./api"
import { quantity, quotaLabel, QuotaMeter } from "./quota-meter"

type Environment = { configured: false } | {
  configured: true; namespace: string; state: string; status: KubernetesProjectDetail["status"]
  quotas?: KubernetesProjectDetail["quotas"]; pods?: KubernetesProjectDetail["pods"]
}
export const productionQuery = (id:string) => apiQuery<Environment>("/projects/"+id+"/production")

const labels: Record<string,string> = {
  "requests.cpu":"CPU requests", "requests.memory":"Memory requests", pods:"Pods", "requests.storage":"Storage requested"
}

export function EnvironmentCard({id, production=false, data, admin}:{
  id:string; production?:boolean; admin:boolean
  data: Pick<KubernetesProjectDetail,"namespace"> & {quotas?:KubernetesProjectDetail["quotas"]; status:string} | null
}) {
  const entries = data?.quotas?.find(q=>q.name==="project-capacity")?.entries
  const title=production?"Production":"Development"
  const base="/projects/"+id
  return <Card className="min-w-0 gap-4 p-5 shadow-none">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <CardTitle>{data ? <Link className="focus-ring inline-flex items-center gap-2 hover:underline" to={base+"/resources?env="+(production?"prod":"dev")}>
        {title}<ArrowRight className="size-4" aria-hidden/></Link> : title}</CardTitle>
      {data && <StatusBadge status={data.status}/>}
    </div>
    <CardDescription>{data ? data.namespace+" · Requests against quota" : "Not provisioned"}</CardDescription>
    {!data && admin && <Link className="text-sm text-primary underline" to={base+"/settings?section=production"}>Configure production</Link>}
    {data && !entries && <p className="text-sm text-muted-foreground">Quota unavailable</p>}
    {entries && <div className="grid gap-4 sm:grid-cols-2">
      {Object.entries(labels).map(([key,label])=>{
        const e=entries.find(item=>item.resource===key)
        const used=quantity(e?.used), hard=quantity(e?.hard)
        return e && <div key={key} className="space-y-1 text-sm">
          <p>{label} · {quotaLabel(key,used)} / {quotaLabel(key,hard)}</p>
          <QuotaMeter resource={key.split(".").pop()!} label={title+" "+label} used={used} hard={hard}/>
          {used!=null && hard!=null && <p className="text-xs text-muted-foreground">Remaining · {quotaLabel(key, Math.max(0,hard-used))}</p>}
        </div>
      })}
    </div>}
  </Card>
}
