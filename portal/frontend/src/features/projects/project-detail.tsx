import { cpuLabel, memoryLabel } from "@/lib/format-compute"
import { QuotaMeter } from "@/components/common/resource-meter"
import { EmptyState, QueryFeedback } from "@/components/common/feedback"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { Navigate, useLocation, useParams } from "react-router"
import { PageHeading } from "@/components/common/page-heading"
import { StatusBadge } from "@/components/common/status-badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { projectQuery, type Quota } from "./api"
import { LiveProjectDetail } from "./live-project-detail"
import { ProjectSections } from "./project-sections"

function QuotaCard({ title, usage }: { title: string; usage: Quota }) {
  const format = (value:number) => usage.unit==="cores" ? cpuLabel(value) : memoryLabel(value*2**30)
  return <Card className="shadow-none">
    <CardHeader><CardTitle>{title}</CardTitle><CardDescription>Namespace quota and measured usage</CardDescription></CardHeader>
    <CardContent>
      <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-3">
        <div><dt className="text-muted-foreground">Requested</dt><dd className="mt-1 font-semibold">{format(usage.requested)}</dd></div>
        <div><dt className="text-muted-foreground">Quota</dt><dd className="mt-1 font-semibold">{format(usage.quota)}</dd></div>
        <div><dt className="text-muted-foreground">Actual usage</dt><dd className="mt-1 font-semibold">{format(usage.actual)}</dd></div>
      </dl>
      <div className="mt-4">
        <QuotaMeter resource={title.toLowerCase()} label={`${title} requested against quota`}
          used={usage.requested} hard={usage.quota} />
      </div>
    </CardContent>
  </Card>
}

export function ProjectDetail() {
  const path = useLocation().pathname
  const { projectId } = useParams()
  const query = useDashboardQuery({ ...projectQuery(projectId ?? ""), enabled: !!projectId })

  if (query.data?.demo && path.split("/")[3]) return <Navigate replace to={`/projects/${encodeURIComponent(projectId ?? "")}`} />
  return <>
    <QueryFeedback query={query} />
    {query.data && !query.data.demo && <LiveProjectDetail data={query.data} updated={query.dataUpdatedAt} />}
    {query.data?.demo && <>
      <PageHeading title={query.data.project.name}
        description={<>Namespace <code className="break-all">{query.data.project.namespace}</code> · {query.data.project.team} · {query.data.project.environment}</>}
        status={<StatusBadge status={query.data.project.status} />} />
      <ProjectSections workloadLabel="Workloads" count={query.data.workloads.length} resources={
        <div className="grid gap-4 @[36rem]/main:grid-cols-2">
          <QuotaCard title="CPU" usage={query.data.cpu} />
          <QuotaCard title="Memory" usage={query.data.memory} />
        </div>
      } workloads={<Card className="shadow-none">
        <CardHeader><CardTitle>Workloads</CardTitle><CardDescription>Readiness and scheduling status</CardDescription></CardHeader>
        <CardContent>
          {query.data.workloads.length === 0 && <EmptyState message="No workloads in this namespace." />}
          {query.data.workloads.length > 0 && <Table>
            <TableHeader className="bg-muted/55"><TableRow>
              <TableHead scope="col">Workload</TableHead><TableHead scope="col">Replicas ready</TableHead><TableHead scope="col">Status</TableHead>
            </TableRow></TableHeader>
            <TableBody>{query.data.workloads.map(item => <TableRow key={item.name}>
              <TableCell className="font-medium">{item.name}</TableCell><TableCell>{item.ready} / {item.desired}</TableCell>
              <TableCell><StatusBadge status={item.status} />
                {item.reason && <p className="mt-1 text-sm text-muted-foreground">{item.reason}</p>}
              </TableCell>
            </TableRow>)}</TableBody>
          </Table>}
        </CardContent>
      </Card>} />
    </>}
  </>
}
