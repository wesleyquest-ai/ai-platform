import { useActiveScroll } from "@/hooks/use-active-scroll"
import { QuotaMeter } from "@/components/common/resource-meter"
import { Inventory, Pods } from "./development-resources"
import { quotaValues, amount } from "@/lib/quota"
import { Card, CardDescription, CardTitle } from "@/components/ui/card"
import type { KubernetesProjectDetail } from "./api"
import { ProjectUsage } from "./project-usage"
import { Link, useSearchParams } from "react-router"
import { resourceSections as sections } from "@/config/navigation"

export function Resources({
  data,
  production = false,
}: {
  data: KubernetesProjectDetail
  production?: boolean
}) {
  const [params] = useSearchParams()
  const section = selectedSection(params)
  const entries = data.quotas
    .flatMap((q) => q.entries.map((entry) => ({ ...entry, quota: q.name })))
    .filter((e) => ["requests.storage", "persistentvolumeclaims"].includes(e.resource))
  return (
    <>
      {section === "usage" && <ProjectUsage data={data} production={production} />}
      {section === "storage" && (
        <Card className="min-w-0 gap-3 p-5 shadow-none">
          <CardTitle>Storage volumes</CardTitle>
          <CardDescription>
            Requests count toward quota. Actual disk usage is measured separately.
          </CardDescription>
          {entries.map((e) => {
            const { used, hard, remaining } = quotaValues(e)
            return (
              <div key={e.quota + e.resource} className="space-y-1 text-sm">
                <div className="flex flex-wrap justify-between gap-2">
                  <span>
                    {e.quota !== "project-capacity" && e.quota + " · "}
                    {e.resource === "requests.storage" ? "Storage requested" : "PVC count"} ·{" "}
                    {amount(e.resource, used)} / {amount(e.resource, hard)}
                  </span>
                  {remaining != null && (
                    <span className="text-muted-foreground">{amount(e.resource, remaining)} available</span>
                  )}
                </div>
                <QuotaMeter label={e.resource} resource={e.resource} used={used} hard={hard} />
              </div>
            )
          })}
          <Inventory id={data.id} production={production} section="storage" />
        </Card>
      )}
      {section === "workloads" && (
        <Card className="min-w-0 p-5 shadow-none">
          <CardTitle>Workloads</CardTitle>
          <Inventory id={data.id} section="workloads" production={production} />
        </Card>
      )}
      {section === "pods" && (
        <Card className="min-w-0 p-5 shadow-none">
          <CardTitle>Pods</CardTitle>
          <Pods data={data} production={production} />
        </Card>
      )}
      {section === "events" && (
        <Card className="min-w-0 p-5 shadow-none">
          <CardTitle>Events</CardTitle>
          <Inventory id={data.id} section="events" production={production} />
        </Card>
      )}
    </>
  )
}

function selectedSection(params: URLSearchParams) {
  const value = params.get("section")
  return value && sections.includes(value) ? value : "usage"
}
export function ResourceNavigation({ production }: { production: boolean }) {
  const [params] = useSearchParams()
  const section = selectedSection(params)
  const nav = useActiveScroll<HTMLElement>(section)
  return (
    <nav ref={nav} aria-label="Resource sections" className="relative flex min-w-0 max-w-full flex-wrap gap-1">
      {sections.map((key) => (
        <Link
          key={key}
          aria-current={key === section ? "page" : undefined}
          className="focus-ring rounded-md px-2 py-2 text-xs @xl/main:px-3 @xl/main:text-sm capitalize hover:bg-muted aria-[current=page]:bg-accent aria-[current=page]:font-semibold"
          to={
            "?" +
            new URLSearchParams({
              ...Object.fromEntries(params),
              env: production ? "prod" : "dev",
              section: key,
            })
          }
        >
          {key}
        </Link>
      ))}
    </nav>
  )
}
