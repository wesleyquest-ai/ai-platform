import { EmptyState } from "@/components/common/feedback"
import { PageHeading } from "@/components/common/page-heading"
import { StatusBadge } from "@/components/common/status-badge"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { KubernetesProjectDetail } from "./api"
import { ProjectUsage } from "./project-usage"

const quotaLabels: Record<string, string> = {
  "requests.cpu": "CPU requests",
  "requests.memory": "Memory requests",
  "limits.cpu": "CPU limits",
  "limits.memory": "Memory limits",
  cpu: "CPU requests (cpu)",
  memory: "Memory requests (memory)",
}

export function LiveProjectDetail({ data }: { data: KubernetesProjectDetail }) {
  return <>
    <PageHeading title={data.namespace} description={`Namespace ${data.namespace}`} demo={false}
      action={<>
        <StatusBadge status={data.status} />
        <Badge variant="outline">Kubernetes</Badge>
      </>} />
    <ProjectUsage namespace={data.namespace} hasPods={data.pods.length > 0} />
    <Card className="shadow-none">
      <CardHeader>
        <CardTitle>Resource quotas</CardTitle>
        <CardDescription>Kubernetes quota usage and limits for CPU and memory.</CardDescription>
      </CardHeader>
      <CardContent>
        {!data.quotas.length && <EmptyState message="No CPU or memory quotas are configured." />}
        {data.quotas.map(quota => <section key={quota.name} aria-label={quota.name} className="mb-5 last:mb-0">
          <h2 className="mb-2 font-medium">{quota.name}</h2>
          <Table>
            <TableHeader><TableRow>
              <TableHead scope="col">Resource</TableHead><TableHead scope="col">Used quota</TableHead>
              <TableHead scope="col">Hard limit</TableHead>
            </TableRow></TableHeader>
            <TableBody>{quota.entries.map(entry => <TableRow key={entry.resource}>
              <TableCell>{quotaLabels[entry.resource] ?? entry.resource}</TableCell>
              <TableCell>{entry.used ?? "Unavailable"}</TableCell>
              <TableCell>{entry.hard}</TableCell>
            </TableRow>)}</TableBody>
          </Table>
        </section>)}
      </CardContent>
    </Card>
    <Card className="shadow-none">
      <CardHeader><CardTitle>Pods</CardTitle><CardDescription>Current phase and container readiness</CardDescription></CardHeader>
      <CardContent>
        {!data.pods.length && <EmptyState message="No pods in this namespace." />}
        {!!data.pods.length && <Table>
          <TableHeader><TableRow>
            <TableHead scope="col">Pod</TableHead><TableHead scope="col">Containers ready</TableHead>
            <TableHead scope="col">Phase</TableHead>
          </TableRow></TableHeader>
          <TableBody>{data.pods.map(pod => <TableRow key={pod.name}>
            <TableCell className="font-medium">{pod.name}</TableCell>
            <TableCell>{pod.ready} / {pod.total}</TableCell>
            <TableCell>
              <StatusBadge status={pod.phase} />
              {pod.reason && <p className="mt-1 text-sm text-muted-foreground">{pod.reason}</p>}
            </TableCell>
          </TableRow>)}</TableBody>
        </Table>}
      </CardContent>
    </Card>
  </>
}
