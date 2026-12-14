import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Navigate, useLocation, useParams } from "react-router"
import { EmptyState, ErrorState, LoadingState } from "@/components/common/feedback"
import { PageHeading } from "@/components/common/page-heading"
import { StatusBadge } from "@/components/common/status-badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { projectQuery, projectUsageQuery, type Quota } from "./api"
import { LiveProjectDetail } from "./live-project-detail"
import { ProjectSections } from "./project-sections"

function QuotaCard({ title, usage }: { title: string; usage: Quota }) {
  return <Card className="shadow-none">
    <CardHeader><CardTitle>{title}</CardTitle><CardDescription>Namespace quota and measured usage</CardDescription></CardHeader>
    <CardContent>
      <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-3">
        <div><dt className="text-muted-foreground">Requested</dt><dd className="mt-1 font-semibold">{usage.requested} {usage.unit}</dd></div>
        <div><dt className="text-muted-foreground">Quota</dt><dd className="mt-1 font-semibold">{usage.quota} {usage.unit}</dd></div>
        <div><dt className="text-muted-foreground">Actual usage</dt><dd className="mt-1 font-semibold">{usage.actual} {usage.unit}</dd></div>
      </dl>
      <progress className="capacity-progress mt-4" aria-label={`${title} requested against quota`}
        value={usage.requested} max={usage.quota} />
    </CardContent>
  </Card>
}

export function ProjectDetail() {
  const path = useLocation().pathname
  const client = useQueryClient()
  const { projectId } = useParams()
  const query = useQuery({ ...projectQuery(projectId ?? ""), enabled: !!projectId, refetchInterval: 30_000 })

  if (query.data?.demo && path.split("/")[3]) return <Navigate replace to={`/projects/${encodeURIComponent(projectId ?? "")}`} />
  return <>
    {query.isPending && <LoadingState />}
    {query.isError && <ErrorState error={query.error} retry={() => void query.refetch()} />}
    {query.data && !query.data.demo && <LiveProjectDetail data={query.data} updated={query.dataUpdatedAt}
      busy={query.isFetching} refresh={() => {
        void query.refetch()
        void client.invalidateQueries({ queryKey: projectUsageQuery(projectId ?? "").queryKey })
        void client.invalidateQueries({ queryKey: ["development", projectId] })
      }} />}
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
