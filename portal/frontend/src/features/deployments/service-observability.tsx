import { useState } from "react"
import { Choice, choices } from "@/components/common/filters"
import { LogView } from "@/components/logs/pod-logs"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { apiQuery } from "@/lib/api"
import { cpuLabel, memoryLabel } from "@/lib/format-compute"
import type { Release } from "./api"

type Traffic = {requests:number;errors:number;end:number}
type Props = { row:Release & {traffic?:Traffic|null}; pods:string[] }
type Readings = Record<string,{cpu:number|null;memory:number|null}>

export function ServiceLogs({row,pods,initialPod,previous}:Props & {initialPod?:string;previous?:boolean}) {
  const [selected,setSelected] = useState(initialPod ?? "")
  const pod = pods.includes(selected)?selected:pods[0]
  if(!pod) return <p>No running service pods reported.</p>
  return <>
    <Choice label="Service pod" className="w-full" value={pod} onChange={setSelected} options={choices(pods)}/>
    <LogView previous={previous && pod === initialPod} key={pod} project={row.project} production={row.environment==="prod"} pod={pod}/>
  </>
}

export function ServiceMetrics({row,pods}:Props) {
  const prod=row.environment==="prod"
  const query=useDashboardQuery({...apiQuery<Readings>("/projects/"+row.project+"/pod-metrics"+(prod?"?environment=prod":"")),
    queryKey:[prod?"production":"development",row.project,"pod-metrics"],enabled:pods.length>0})
  const readings=query.data
  function total(key:"cpu"|"memory") {
    if(!pods.length || !readings || pods.some(p=>readings[p]?.[key]==null)) return "—"
    const sum=pods.reduce((n,p)=>n+(readings[p][key]??0),0)
    return key==="cpu"?cpuLabel(sum):memoryLabel(sum)
  }
  const traffic=row.traffic
  return <>
    <div className="grid grid-cols-2 gap-2">
      <Metric label="CPU · 5 min average" value={total("cpu")}/>
      <Metric label="Memory · working set" value={total("memory")}/>
    </div>
    {query.error && <p role="alert">Pod metrics unavailable.</p>}
    {pods.length===0?<p>No service pods reported.</p>:<>
      <p className="text-xs text-muted-foreground">Totals require samples from every pod in this deployment.</p>
      {pods.map(p=>{
        const data=readings?.[p]
        return <div key={p} className="border-b pb-2">
          <code className="break-all text-xs">{p}</code>
          <p>{data?.cpu==null?"—":cpuLabel(data.cpu)} · {data?.memory==null?"—":memoryLabel(data.memory)}</p>
        </div>
      })}
    </>}
    <h3 className="font-semibold">Gateway traffic</h3>
    {traffic?<><div className="grid grid-cols-2 gap-2">
      <Metric label="HTTP requests" value={traffic.requests.toLocaleString()}/>
      <Metric label="HTTP 5xx" value={traffic.errors.toLocaleString()}/>
    </div>
    <p className="text-xs text-muted-foreground">Five full minutes ending at {new Date(traffic.end*1000).toLocaleTimeString()}. Direct internal requests and WebSockets are excluded.</p></>:
      <p className="text-muted-foreground">{row.exposure==="internal"?"Internal requests bypass the gateway and are not counted.":"Gateway counters unavailable."}</p>}
  </>
}

function Metric({label,value}:{label:string;value:string}) {
  return <div className="rounded-lg border p-3"><div className="text-xs text-muted-foreground">{label}</div>
    <strong className="text-lg tabular-nums">{value}</strong></div>
}
