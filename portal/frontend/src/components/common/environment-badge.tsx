export function EnvironmentBadge({ environment }: { environment: string }) {
  const tone = environment === "prod" ? "bg-environment-prod-subtle text-environment-prod" : "bg-info-subtle text-environment-dev"
  return <span className={"inline-flex shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide " + tone}>
    {environment}
  </span>
}
