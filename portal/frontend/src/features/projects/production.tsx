import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "react-router"
import { apiQuery } from "@/lib/api"
import { Card, CardTitle, CardDescription } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { StatusBadge } from "@/components/common/status-badge"
import { ErrorState, LoadingState } from "@/components/common/feedback"
import type { KubernetesProjectDetail } from "./api"
import { ProjectManager } from "./project-manager"
import { Inventory } from "./development-resources"
import { Deployments } from "./deployments"
import { quantity, QuotaMeter } from "./quota-meter"

type Environment = { configured: false } | {
  configured: true; namespace: string; state: string; quotas?: KubernetesProjectDetail["quotas"]
}
export const productionQuery = (id:string) => apiQuery<Environment>("/projects/"+id+"/production")

const labels: Record<string,string> = {
  "requests.cpu":"CPU requests", "requests.memory":"Memory requests", pods:"Pods",
  "limits.cpu":"CPU limits", "limits.memory":"Memory limits",
  "requests.storage":"Storage requested", persistentvolumeclaims:"PVC count",
}

export function Production({ id, admin, view }: { id:string; admin:boolean; view:"overview"|"production"|"storage" }) {
  const [editing,setEditing] = useState(false)
  const query = useQuery({...productionQuery(id),refetchInterval:30000})
  const data = query.data
  if (editing && admin) return <ProjectManager editor={{id,mode:"production"}} close={()=>{setEditing(false);void query.refetch()}}/>
  if (query.isError) return <ErrorState error={query.error} retry={()=>void query.refetch()}/>
  if (!data) return <LoadingState/>
  const entries = data.configured ? data.quotas?.find(q=>q.name==="project-capacity")?.entries : undefined
  const keys = view==="storage" ? ["requests.storage","persistentvolumeclaims"] :
    view==="overview" ? ["requests.cpu","requests.memory","pods"] : Object.keys(labels)
  return <div className="col-span-full grid min-w-0 gap-4">
    <Card className="gap-4 p-5 shadow-none">
      <div className="flex flex-wrap items-center gap-3">
        <CardTitle><Link to={"/projects/"+id+"/production"}>Production{view==="storage"?" storage":""}</Link></CardTitle>
        {data.configured && <StatusBadge status={data.state}/>}
        {admin && view==="production" && <Button className="ml-auto" size="sm" variant={data.configured?"outline":"default"}
          onClick={()=>setEditing(true)}>{data.configured?"Manage resources":"Create production environment"}</Button>}
      </div>
      <CardDescription>{data.configured ? data.namespace+" · Allocated / quota" : "Not provisioned"}</CardDescription>
      {data.configured && !entries && <p role="status" className="text-sm">Waiting for the production quota. Check Argo CD and read access if this persists.</p>}
      {entries && <div className="grid gap-4 @2xl/main:grid-cols-3">
        {keys.map(key=>{
          const entry=entries.find(e=>e.resource===key)
          return entry && <div key={key} className="space-y-1 text-sm">
            <p>{labels[key]} · {entry.used??"—"} / {entry.hard}</p>
            <QuotaMeter resource={key.split(".").pop()!} label={"Production "+labels[key]} used={quantity(entry.used)} hard={quantity(entry.hard)}/>
          </div>
        })}
      </div>}
      {data.configured && view==="storage" && <Inventory id={id} section="storage" production/>}
    </Card>
    {data.configured && view==="production" && <Deployments project={id} environment="prod"/>}
  </div>
}
