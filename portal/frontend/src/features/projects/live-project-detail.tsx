import { EmptyState } from "@/components/common/feedback"
import { PageHeading } from "@/components/common/page-heading"
import { StatusBadge } from "@/components/common/status-badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { KubernetesProjectDetail } from "./api"
import { ProjectSections } from "./project-sections"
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
    <PageHeading title={data.namespace} description={<>Kubernetes namespace <code className="break-all">{data.namespace}</code></>} demo={false}
      status={<StatusBadge status={data.status} />} />
    <ProjectSections workloadLabel="Pods" count={data.pods.length} resources={
      <div className="grid items-start gap-4 @3xl/main:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
        <ProjectUsage namespace={data.namespace} hasPods={data.pods.length > 0} />
        <Card className="min-w-0 gap-0 overflow-hidden py-0 shadow-none">
          <CardHeader className="border-b px-5 pt-5">
            <CardTitle>Resource quotas</CardTitle>
            <CardDescription>Kubernetes quota usage and limits for CPU and memory.</CardDescription>
          </CardHeader>
          {!data.quotas.length && <EmptyState message="No CPU or memory quotas are configured." />}
          {data.quotas.map(quota => <section key={quota.name} aria-label={quota.name} className="border-t first:border-t-0">
            <h2 className="px-5 py-3 text-sm font-medium">{quota.name}</h2>
            <Table>
              <TableHeader className="bg-background"><TableRow>
                <TableHead className="pl-5" scope="col">Resource</TableHead>
                <TableHead scope="col">Used quota</TableHead><TableHead scope="col">Hard limit</TableHead>
              </TableRow></TableHeader>
              <TableBody>{quota.entries.map(entry => <TableRow key={entry.resource}>
                <TableCell className="py-3 pl-5 font-medium">{quotaLabels[entry.resource] ?? entry.resource}</TableCell>
                <TableCell>{entry.used ?? "Unavailable"}</TableCell>
                <TableCell>{entry.hard}</TableCell>
              </TableRow>)}</TableBody>
            </Table>
          </section>)}
        </Card>
      </div>
    } workloads={
      <Card className="gap-0 py-0 shadow-none">
        <CardHeader className="border-b px-5 pt-5"><CardTitle>Pods</CardTitle>
          <CardDescription>Current phase and container readiness</CardDescription></CardHeader>
        {!data.pods.length
          ? <CardContent><EmptyState message="No pods in this namespace." /></CardContent>
          : <Table>
            <TableHeader className="bg-background"><TableRow>
              <TableHead className="pl-5" scope="col">Pod</TableHead><TableHead scope="col">Containers ready</TableHead>
              <TableHead scope="col">Phase</TableHead>
            </TableRow></TableHeader>
            <TableBody>{data.pods.map(pod => <TableRow key={pod.name}>
              <TableCell className="py-3 pl-5 font-medium">{pod.name}</TableCell>
              <TableCell>{pod.ready} / {pod.total}</TableCell>
              <TableCell><StatusBadge status={pod.phase} />
                {pod.reason && <p className="mt-1 text-sm text-muted-foreground">{pod.reason}</p>}
              </TableCell>
            </TableRow>)}</TableBody>
          </Table>}
      </Card>
    } />
  </>
}
