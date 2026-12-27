import { Link } from "react-router"
import { useQuery } from "@tanstack/react-query"
import { sessionQuery } from "../auth/api"
import { canManageServices } from "@/config/navigation"
import { Promote } from "../deployments/promotion"
import { type Release } from "../deployments/api"
import { type PipelineItem, pipelineLink } from "../pipelines/pipeline-api"
import { pipelineRows, version, versionDiff } from "../pipelines/pipeline-filters"

export function PendingChanges({
  items,
  project,
  releases,
  production,
}: {
  items: PipelineItem[]
  project: string
  releases: Release[]
  production: boolean
}) {
  const user = useQuery(sessionQuery).data?.user
  const manager = canManageServices(user, project)
  const groups = pipelineRows(items, project, "", "", "", "").rows
  const dags = groups.filter((g) => versionDiff(g) || (production && version(g.dev) && !g.prod))
  const prod = new Map(releases.filter((r) => r.environment === "prod").map((r) => [r.service, r]))
  const services = releases.filter((r) => {
    const live = prod.get(r.service)
    return (
      r.environment === "dev" &&
      r.production_configured &&
      r.managed &&
      r.images.length === 1 &&
      (!live || (live.images.length === 1 && live.images[0] !== r.images[0]))
    )
  })
  if (!dags.length && !services.length) return null
  return (
    <details className="col-span-full border-t pt-3">
      <summary className="cursor-pointer font-medium">
        Production changes to review · {dags.length + services.length}
      </summary>
      <div className="mt-2 max-h-60 divide-y overflow-auto">
        {dags.map((g) => {
          const dev = g.dev!
          const review = manager && dev.health?.snapshot?.runs[0]?.state === "success"
          return (
            <div key={g.dag} className="flex flex-wrap items-center gap-2 py-2">
              <Link className="mr-auto break-all hover:underline" to={pipelineLink(dev)}>
                {g.dag}
              </Link>
              <span className="text-xs text-muted-foreground">
                Pipeline · {g.prod ? "Versions differ" : "First release"}
              </span>
              <Link
                className="text-xs font-medium text-primary underline"
                to={pipelineLink(dev) + (review ? "&review=promote" : "")}
              >
                {review ? "Review promotion" : "View DEV"}
              </Link>
            </div>
          )
        })}
        {services.map((r) => (
          <div key={r.application} className="flex flex-wrap items-center gap-2 py-2">
            <Link
              className="mr-auto break-all hover:underline"
              to={"/projects/" + project + "/deployments?env=dev&release=" + encodeURIComponent(r.application)}
            >
              {r.service}
            </Link>
            <span className="text-xs text-muted-foreground">
              Deployment · {prod.has(r.service) ? "Images differ" : "First release"}
            </span>
            {manager && <Promote row={r} />}
          </div>
        ))}
      </div>
    </details>
  )
}
