import { Link } from "react-router"

import { EnvironmentBadge } from "@/components/common/environment-badge"
import type { ReleaseSummary } from "../deployments/api"

import { type PipelineItem, pipelineLink } from "../pipelines/pipeline-api"
export function ContinueWorking({
  pipeline: dag,
  service,
}: {
  pipeline?: PipelineItem
  service?: ReleaseSummary
}) {
  const links: { label: string; project: string; name: string; to: string; env?: string }[] = []
  if (dag)
    links.push({
      label: "Pipeline",
      project: dag.project,
      name: dag.dag,
      env: dag.environment,
      to: pipelineLink(dag),
    })
  if (service)
    links.push({
      label: "Deployment",
      project: service.project,
      name: service.service,
      env: service.environment,
      to:
        "/deployments?" +
        new URLSearchParams({
          project: service.project,
          env: service.environment,
          release: service.application,
        }),
    })
  if (!links.length) return null
  return (
    <section aria-label="Continue working" className="flex min-w-0 flex-wrap items-center gap-2">
      <h2 className="text-sm font-medium">Continue working</h2>
      <div className="contents">
        {links.map((l) => (
          <Link
            key={l.label}
            to={l.to}
            className="focus-ring flex min-w-0 max-w-full items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm hover:bg-muted"
          >
            <span className="min-w-0">
              <span className="block truncate text-xs text-muted-foreground">
                {l.label} · {l.project}
              </span>
              <strong className="block truncate">{l.name}</strong>
            </span>
            {l.env && <EnvironmentBadge environment={l.env} />}
          </Link>
        ))}
      </div>
    </section>
  )
}
