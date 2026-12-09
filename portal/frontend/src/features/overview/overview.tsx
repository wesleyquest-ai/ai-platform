import { useQuery } from "@tanstack/react-query"
import { Activity, Boxes, Cpu, Database, FolderKanban, HardDrive, MemoryStick, Terminal } from "lucide-react"
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { EmptyState, ErrorState, LoadingState } from "@/components/common/feedback"
import { PageHeading } from "@/components/common/page-heading"
import { StatusBadge } from "@/components/common/status-badge"
import { activitiesQuery, resourcesQuery, servicesQuery, summaryQuery } from "./api"

const metrics = [
  { key: "total_projects", label: "Total Projects", icon: FolderKanban },
  { key: "active_workspaces", label: "Active Workspaces", icon: Terminal },
  { key: "running_jobs", label: "Running Jobs", icon: Activity },
  { key: "registered_models", label: "Registered Models", icon: Boxes },
] as const

const resourceLabels = {
  cpu: { label: "CPU", icon: Cpu },
  memory: { label: "Memory", icon: MemoryStick },
  gpu: { label: "GPU", icon: Database },
  storage: { label: "Storage", icon: HardDrive },
}

const chartConfig = {
  cpu: { label: "CPU", color: "var(--chart-cpu)" },
  memory: { label: "Memory", color: "var(--chart-memory)" },
}

const activityTime = new Intl.DateTimeFormat("en", {
  month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC", hour12: false,
})

export function Overview() {
  const summary = useQuery(summaryQuery)
  const resources = useQuery(resourcesQuery)
  const services = useQuery(servicesQuery)
  const activities = useQuery(activitiesQuery)

  return (
    <>
      <PageHeading title="Overview" description="Monitor platform resources, services, and recent activity." />
      <section aria-label="Platform summary">
        {summary.isPending && <LoadingState />}
        {summary.isError && <ErrorState error={summary.error} retry={() => void summary.refetch()} />}
        {summary.data && <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {metrics.map(({ key, label, icon: Icon }) => <Card key={key} className="gap-3 py-4 shadow-none">
            <CardHeader className="flex flex-row items-center justify-between gap-2 px-4">
              <CardTitle className="text-sm font-medium text-muted-foreground">{label}</CardTitle>
              <Icon className="size-4 shrink-0 text-primary" aria-hidden="true" />
            </CardHeader>
            <CardContent className="px-4 text-3xl font-semibold tracking-tight tabular-nums">{summary.data[key]}</CardContent>
          </Card>)}
        </div>}
      </section>
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)]">
        <Card className="min-w-0 shadow-none">
          <CardHeader><CardTitle>Resource utilization</CardTitle><CardDescription>Sample CPU and memory usage over 24 hours (UTC)</CardDescription></CardHeader>
          <CardContent className="min-w-0">
            {resources.isPending && <LoadingState />}
            {resources.isError && <ErrorState error={resources.error} retry={() => void resources.refetch()} />}
            {resources.data && (resources.data.trend.length ? <>
              <ChartContainer config={chartConfig} className="aspect-auto h-56 w-full sm:h-64">
                <AreaChart accessibilityLayer data={resources.data.trend} margin={{ left: 4, right: 10, top: 5 }}>
                  <CartesianGrid vertical={false} />
                  <XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={30} />
                  <YAxis width={42} tickLine={false} axisLine={false} domain={[0, 100]} tickFormatter={value => `${value}%`} />
                  <ChartTooltip content={<ChartTooltipContent />} />
                  <Area dataKey="memory" type="monotone" stroke="var(--color-memory)" fill="var(--color-memory)" fillOpacity={0.12} strokeWidth={2} />
                  <Area dataKey="cpu" type="monotone" stroke="var(--color-cpu)" fill="var(--color-cpu)" fillOpacity={0.12} strokeWidth={2} />
                </AreaChart>
              </ChartContainer>
              <div className="mt-2 flex items-center justify-center gap-5 text-sm text-muted-foreground">
                <span className="flex items-center gap-2"><span className="size-2 rounded-full bg-[var(--chart-cpu)]" />CPU</span>
                <span className="flex items-center gap-2"><span className="size-2 rounded-full bg-[var(--chart-memory)]" />Memory</span>
              </div>
            </> : <EmptyState message="No resource history available." />)}
          </CardContent>
        </Card>
        <Card className="shadow-none">
          <CardHeader><CardTitle>Capacity snapshot</CardTitle><CardDescription>Current usage against total capacity</CardDescription></CardHeader>
          <CardContent className="space-y-5">
            {resources.isPending && <LoadingState />}
            {resources.isError && <p className="text-sm text-muted-foreground">Capacity is unavailable.</p>}
            {resources.data?.items.length === 0 && <EmptyState message="No capacity data available." />}
            {resources.data?.items.map(resource => {
              const { label, icon: Icon } = resourceLabels[resource.key]
              return <div key={resource.key} className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-1 text-sm">
                  <span className="flex items-center gap-2 font-medium"><Icon className="size-4 text-primary" aria-hidden="true" />{label}</span>
                  <span className="text-muted-foreground tabular-nums">{resource.used} / {resource.capacity} {resource.unit}</span>
                </div>
                <progress aria-label={`${label} utilization`} className="block h-2 w-full overflow-hidden rounded-full bg-muted accent-primary"
                  value={resource.used} max={resource.capacity} />
              </div>
            })}
          </CardContent>
        </Card>
      </div>
      <div className="grid gap-5 xl:grid-cols-2">
        <Card className="gap-2 shadow-none">
          <CardHeader><CardTitle>Platform services</CardTitle><CardDescription>Sample integration status</CardDescription></CardHeader>
          <CardContent>
            {services.isPending && <LoadingState />}
            {services.isError && <ErrorState error={services.error} retry={() => void services.refetch()} />}
            {services.data?.items.length === 0 && <EmptyState message="No services available." />}
            {services.data?.items.map(service => <div key={service.name} className="flex flex-wrap items-center justify-between gap-2 border-b py-3 last:border-0">
              <div>{service.url
                ? <a className="focus-ring font-medium text-primary underline-offset-4 hover:underline" href={service.url} target="_blank" rel="noreferrer">{service.name}</a>
                : <span className="font-medium">{service.name}</span>}
                <p className="text-sm text-muted-foreground">{service.category}</p>
              </div>
              <StatusBadge status={service.status} />
            </div>)}
          </CardContent>
        </Card>
        <Card className="min-w-0 shadow-none">
          <CardHeader><CardTitle>Recent activity</CardTitle><CardDescription>Sample activity across projects</CardDescription></CardHeader>
          <CardContent>
            {activities.isPending && <LoadingState />}
            {activities.isError && <ErrorState error={activities.error} retry={() => void activities.refetch()} />}
            {activities.data?.items.length === 0 && <EmptyState message="No recent activity." />}
            {!!activities.data?.items.length && <Table>
              <TableHeader><TableRow><TableHead scope="col">Event</TableHead><TableHead scope="col">Status</TableHead></TableRow></TableHeader>
              <TableBody>{activities.data.items.map(event => <TableRow key={event.id}>
                <TableCell className="py-3 whitespace-normal">
                  <p className="font-medium">{event.title}</p>
                  <p className="text-sm text-muted-foreground">{event.kind} · {event.project} · <time dateTime={event.occurred_at}>{activityTime.format(new Date(event.occurred_at))} UTC</time></p>
                </TableCell>
                <TableCell><StatusBadge status={event.status} /></TableCell>
              </TableRow>)}</TableBody>
            </Table>}
          </CardContent>
        </Card>
      </div>
    </>
  )
}
