import { PodLogs } from "./pod-logs"
import { quantity, quotaLabel } from "./quota-meter"
import { useQuery } from "@tanstack/react-query"
import { apiQuery } from "@/lib/api"
import { cpuLabel, memoryLabel } from "@/lib/format-compute"
import { ErrorState, EmptyState, LoadingState } from "@/components/common/feedback"
import { StatusBadge } from "@/components/common/status-badge"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { KubernetesProjectDetail } from "./api"

const columns = {
  workloads: ["kind","name","state"],
  storage: ["name","status","capacity","access_modes","storage_class"],
  events: ["time","type","object","reason"],
}

export function Inventory({id, section, production=false}: {id:string; production?:boolean; section:keyof typeof columns}) {
  const query = useQuery({...apiQuery<Record<string,string>[]>(`/projects/${id}/inventory/${section}${production?"?environment=prod":""}`),
    queryKey:[production?"production":"development", id, section], refetchInterval:30000})
  if (query.isPending) return <LoadingState />
  if (query.isError) return <ErrorState error={query.error} retry={() => void query.refetch()} />
  if (!query.data.length) return <EmptyState message={`No ${section} found.`} />
  return <Table aria-label={section}>
    <TableHeader><TableRow>{columns[section].map(k => <TableHead key={k} className="capitalize">{k.replace("_"," ")}</TableHead>)}</TableRow></TableHeader>
    <TableBody>{query.data.map((row,i) => <TableRow key={i}>{columns[section].map(k =>
      <TableCell key={k}>{k==="capacity" && quantity(row[k])!=null ? quotaLabel("storage",quantity(row[k])) : k === "time" && row[k] ? new Date(row[k]).toLocaleString() : row[k]}</TableCell>)}</TableRow>)}</TableBody>
  </Table>
}

function age(date: string | null) {
  if (!date) return "—"
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(date))/60000))
  return minutes < 60 ? minutes + "m" : minutes < 1440 ? Math.floor(minutes/60) + "h" : Math.floor(minutes/1440) + "d"
}

type Readings = Record<string,{cpu:number|null;memory:number|null}>
function priority(pod: KubernetesProjectDetail["pods"][number]) {
  if (pod.phase === "Failed" || pod.reason === "Unschedulable") return 0
  if (pod.phase === "Pending" || (pod.phase === "Running" && pod.ready < pod.total)) return 1
  return 2
}

export function Pods({data, production=false}: {data: KubernetesProjectDetail;production?:boolean}) {
  const query = useQuery({...apiQuery<Readings>(`/projects/${data.id}/pod-metrics${production?"?environment=prod":""}`),
    queryKey:[production?"production":"development",data.id,"pod-metrics"], enabled:!!data.pods.length, refetchInterval:30000})
  if (!data.pods.length) return <EmptyState message="No pods in this namespace." />
  return <>
    {query.isError && <p role="status" className="px-4 py-2 text-sm">Pod measurements are unavailable.</p>}
    <Table aria-label={production?"Production pods":"Development pods"}>
      <TableHeader><TableRow>{["Pod","Logs","Ready","Phase","Node","CPU usage","Memory usage","Restarts","Age"].map(label =>
        <TableHead key={label}>{label}</TableHead>)}</TableRow></TableHeader>
      <TableBody>{[...data.pods].sort((a, b) => priority(a) - priority(b)).map(pod => {
        const m = query.isError ? undefined : query.data?.[pod.name]
        return <TableRow key={pod.name}>
          <TableCell className="min-w-44 max-w-80 whitespace-normal [overflow-wrap:anywhere]">{pod.name}</TableCell>
          <TableCell><PodLogs project={data.id} pod={pod.name} production={production}/></TableCell>
          <TableCell>{pod.ready} / {pod.total}</TableCell>
          <TableCell><StatusBadge status={pod.phase} />{pod.reason && <p>{pod.reason}</p>}</TableCell>
          <TableCell>{pod.node_name ?? "Unassigned"}</TableCell>
          <TableCell>{m?.cpu == null ? "—" : cpuLabel(m.cpu)}</TableCell>
          <TableCell>{m?.memory == null ? "—" : memoryLabel(m.memory)}</TableCell>
          <TableCell>{pod.restarts ?? "—"}</TableCell>
          <TableCell title={pod.created_at ?? undefined}>{age(pod.created_at)}</TableCell>
        </TableRow>
      })}</TableBody>
    </Table>
  </>
}
