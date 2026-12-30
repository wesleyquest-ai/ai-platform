import { ArrowUpRight } from "lucide-react"
import { EmptyState, QueryFeedback } from "@/components/common/feedback"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { StatusBadge } from "@/components/common/status-badge"
import { Badge } from "@/components/ui/badge"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { activitiesQuery, servicesQuery } from "./api"
import { ResourceTrend } from "./resource-panel"

const activityTime = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
  hour12: false,
})

function RecentActivity() {
  const query = useDashboardQuery(activitiesQuery)
  return (
    <Card className="min-w-0 gap-0 py-0 shadow-none">
      <CardHeader className="gap-1.5 border-b px-4 pt-4 [.border-b]:pb-4 sm:px-5">
        <CardTitle>
          <h2>Recent activity</h2>
        </CardTitle>
        <CardDescription>Pipeline, model, and workspace events</CardDescription>
        {query.data?.demo && (
          <CardAction>
            <Badge variant="outline">Demo data</Badge>
          </CardAction>
        )}
      </CardHeader>
      <QueryFeedback query={query} />
      {query.data?.items.length === 0 && <EmptyState message="No recent activity." />}
      <CardContent className="px-4 sm:px-5">
        <ul className="divide-y">
          {query.data?.items.map((event) => (
            <li key={event.id} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5 py-3">
              <div className="min-w-0">
                <p className="text-sm font-medium">{event.title}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {event.project} ·{" "}
                  <time dateTime={event.occurred_at}>
                    {activityTime.format(new Date(event.occurred_at))} UTC
                  </time>
                </p>
              </div>
              <StatusBadge status={event.status} />
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}

function PlatformServices() {
  const query = useDashboardQuery(servicesQuery)
  return (
    <Card className="min-w-0 gap-0 py-0 shadow-none">
      <CardHeader className="gap-1.5 border-b px-4 pt-4 [.border-b]:pb-4 sm:px-5">
        <CardTitle>
          <h2>Platform services</h2>
        </CardTitle>
        <CardDescription>Integration status</CardDescription>
        {query.data?.demo && (
          <CardAction>
            <Badge variant="outline">Demo data</Badge>
          </CardAction>
        )}
      </CardHeader>
      <QueryFeedback query={query} />
      {query.data?.items.length === 0 && <EmptyState message="No services available." />}
      <CardContent className="p-3 sm:p-4">
        <ul className="grid gap-2 @xl/main:grid-cols-2 @4xl/main:grid-cols-3">
          {query.data?.items.map((service) => (
            <li
              key={service.name}
              className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-md bg-background px-3 py-2.5"
            >
              <div className="min-w-0">
                {service.url ? (
                  <a
                    className="focus-ring inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"
                    href={service.url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {service.name}
                    <ArrowUpRight className="size-3" aria-hidden="true" />
                  </a>
                ) : (
                  <p className="text-sm font-medium">{service.name}</p>
                )}
                <p className="text-xs text-muted-foreground">{service.category}</p>
              </div>
              <StatusBadge status={service.status} />
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}

export function DemoOverview() {
  return (
    <>
      <div className="grid items-start gap-4 @3xl/main:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <ResourceTrend />
        <RecentActivity />
      </div>
      <PlatformServices />
    </>
  )
}
