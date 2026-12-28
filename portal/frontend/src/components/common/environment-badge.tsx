export function EnvironmentBadge({ environment, full = false }: { environment: string; full?:boolean }) {
  const tone = environment==="shared"?"bg-muted text-muted-foreground":environment === "prod" ? "bg-environment-prod-subtle text-environment-prod" : "bg-info-subtle text-environment-dev"
  return <span className={"inline-flex shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide " + tone}>
    {full && environment==="prod" ? "Production" : full && environment==="dev" ? "Development" : environment}
  </span>
}
