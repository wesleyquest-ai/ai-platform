import type { ReactNode } from "react"
import { Table, TableBody, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { EnvironmentBadge } from "./environment-badge"

export const envs = ["dev", "prod"] as const
export function environmentFilter(params: URLSearchParams) {
  const env = params.get("env")
  return env === "dev" || env === "prod" ? env : ""
}
export function EnvironmentTable({
  title,
  columns,
  children,
  actions,
}: {
  title: string
  columns: readonly string[]
  children: ReactNode
  actions?: boolean
}) {
  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <Table
        data-environments
        className="table-fixed @max-3xl/main:block [&_td]:whitespace-normal [&_td]:[overflow-wrap:anywhere]"
      >
        <TableHeader className="@max-3xl/main:sr-only">
          <TableRow className="[&_th]:px-4 [&_th]:text-xs [&_th]:text-muted-foreground">
            <TableHead className="w-[26%]">{title}</TableHead>
            {columns.map((env) => (
              <TableHead key={env}>
                <EnvironmentBadge environment={env} />
              </TableHead>
            ))}
            {actions && (
              <TableHead data-row-action className="w-40 text-right">
                Action
              </TableHead>
            )}
          </TableRow>
        </TableHeader>
        <TableBody className="@max-3xl/main:block">{children}</TableBody>
      </Table>
    </div>
  )
}
export function EnvironmentValue({ env, children }: { env: string; children: ReactNode }) {
  return (
    <div className="min-w-0 @max-3xl/main:mt-2 @max-3xl/main:grid @max-3xl/main:grid-cols-[3.5rem_minmax(0,1fr)] @max-3xl/main:items-center">
      <span className="@3xl/main:hidden">
        <EnvironmentBadge environment={env} />
      </span>
      {children}
    </div>
  )
}

export function Comparison({
  dev,
  prod,
  first = false,
  pending = false,
}: {
  dev?: string
  prod?: string
  first?: boolean
  pending?: boolean
}) {
  const label = pending
    ? "Checking"
    : first && dev
      ? "First release"
      : !dev || !prod
        ? "Unknown"
        : dev === prod
          ? "Up to date"
          : "Versions differ"
  return (
    <span
      className={
        "mt-1 block text-xs font-medium " +
        (label === "Versions differ" ? "text-warning" : "text-muted-foreground")
      }
      title={["DEV · " + (dev || "—"), "PROD · " + (prod || "—")].join("\n")}
    >
      {label}
      {label === "Versions differ" && dev && prod && dev.slice(0, 10) !== prod.slice(0, 10) && (
        <span className="mt-1 block break-all font-mono text-xs text-muted-foreground">
          DEV {dev.slice(0, 10)} · PROD {prod.slice(0, 10)}
        </span>
      )}
    </span>
  )
}
