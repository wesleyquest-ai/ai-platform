import { ArrowUpRight, Box, ChevronRight } from "lucide-react"
import { Pin } from "@/components/common/pin"
import { usePins } from "@/hooks/use-preference"
import { Link } from "react-router"
import { EnvironmentBadge } from "@/components/common/environment-badge"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { attention, progressing, type Release } from "./api"
import { Promote } from "./promotion"
import { imageVersion, ReleaseStatus } from "./release-status"
import { modeName } from "./service-exposure"

import { primary, groupServices, type Group } from "./service-groups"
type Select = (row: Release) => void

function EnvironmentCell({ row, select }: { row: Release; select: Select }) {
  const version = row.images[0] ? imageVersion(row.images[0]) : "Pending image"
  const access = row.exposure === "public" ? "Public" : modeName(row.exposure)
  return (
    <div className="flex min-w-0 items-center gap-1">
      <button
        type="button"
        onClick={() => select(row)}
        aria-label={[
          row.service,
          row.environment,
          row.health,
          row.sync,
          row.operation,
          version,
          row.ready != null && row.desired != null && row.ready + "/" + row.desired + " ready",
        ]
          .filter(Boolean)
          .join(" ")}
        className="focus-ring flex min-h-9 min-w-0 flex-1 flex-col items-start gap-1 rounded text-left hover:underline"
      >
        <ReleaseStatus row={row} />
        <span className="flex w-full min-w-0 gap-2 text-xs text-muted-foreground">
          <span title={row.images.join(", ")} className="min-w-0 truncate font-mono">
            {version}
            {row.images.length > 1 && " +" + (row.images.length - 1)}
          </span>
          {row.ready != null && row.desired != null && row.ready >= row.desired && (
            <span className="shrink-0 tabular-nums">
              {row.ready}/{row.desired} ready
            </span>
          )}
        </span>
      </button>
      {row.external_url && (
        <a
          className="focus-ring inline-flex shrink-0 items-center gap-0.5 rounded p-1 text-xs text-primary hover:bg-accent"
          href={row.external_url}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Open ${row.service} ${row.environment} · ${access}`}
          title={access}
        >
          {row.exposure === "public" && "Public"}
          <ArrowUpRight className="size-4" />
        </a>
      )}
    </div>
  )
}

function RowAction({ group, visible, select }: { group: Group; visible: Group; select: Select }) {
  const row = primary(group)
  if (attention(row))
    return (
      <Button
        size="sm"
        variant="outline"
        className="border-destructive/30 text-destructive hover:bg-destructive-subtle hover:text-destructive"
        onClick={() => select(row)}
      >
        Inspect{row !== visible.dev && row !== visible.prod && " " + row.environment.toUpperCase()}{" "}
        <ChevronRight />
      </Button>
    )
  const { dev, prod } = group
  if (prod && progressing(prod)) return <span className="text-xs text-processing">PROD updating</span>
  if (dev && progressing(dev)) return <span className="text-xs text-processing">DEV updating</span>
  if (
    dev &&
    prod &&
    dev.images.length > 0 &&
    dev.images.length === prod.images.length &&
    dev.images.every((image, i) => image === prod.images[i]) &&
    prod.health === "Healthy"
  ) {
    return <span className="text-xs text-muted-foreground">Same image</span>
  }
  return dev ? <Promote row={dev} /> : null
}

export function ServiceTable({
  rows,
  all,
  select,
  project,
  environment,
}: {
  rows: Release[]
  all: Release[]
  select: Select
  project?: string
  environment: string
}) {
  const { pins, toggle } = usePins("service-pins")
  const { groups, complete, sorted } = groupServices(rows, all, pins)
  const columns = (["dev", "prod"] as const).filter((env) => !environment || env === environment)
  return (
    <>
      <div className="overflow-hidden rounded-xl border bg-card">
        <Table className="table-fixed @max-3xl/main:block [&_td]:whitespace-normal [&_td]:[overflow-wrap:anywhere]">
          <TableHeader className="bg-muted/40 @max-3xl/main:sr-only">
            <TableRow className="[&_th]:px-4 [&_th]:text-xs [&_th]:text-muted-foreground">
              <TableHead className="w-[26%]">Service</TableHead>
              {columns.map((env) => (
                <TableHead key={env}>
                  <span className="flex items-center gap-2">
                    <EnvironmentBadge environment={env} />
                  </span>
                </TableHead>
              ))}
              <TableHead className="w-40 text-right">Action</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="@max-3xl/main:block">
            {sorted.map(([key, group]) => {
              const service = complete.get(key) ?? group
              const row = primary(service)
              return (
                <TableRow
                  key={key}
                  className={
                    "@max-3xl/main:grid @max-3xl/main:grid-cols-[minmax(0,1fr)_auto] @max-3xl/main:p-3 [&_td]:p-0 @3xl/main:[&_td]:p-4 " +
                    (attention(row) ? "bg-destructive-subtle/50 shadow-[inset_3px_0_var(--destructive)]" : "")
                  }
                >
                  <TableCell className="min-w-0">
                    <div className="flex items-center gap-3">
                      <span className="hidden size-8 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground @4xl/main:grid">
                        <Box className="size-4" />
                      </span>
                      <div className="min-w-0">
                        <Pin label={row.service} pinned={pins.has(key)} toggle={() => toggle(key)} />
                        <button
                          className="focus-ring text-left font-semibold hover:text-primary hover:underline"
                          onClick={() => select(primary(group))}
                        >
                          {row.service}
                        </button>
                        {service.dev?.images.length &&
                        service.prod?.images.length &&
                        !environment &&
                        [...service.dev.images].sort().join(",") !== [...service.prod.images].sort().join(",") ? (
                          <p className="text-xs text-muted-foreground">DEV and PROD images differ</p>
                        ) : null}
                        {!project && (
                          <Link
                            className="mt-0.5 block text-xs text-muted-foreground hover:underline"
                            to={"/projects/" + row.project + "/deployments"}
                          >
                            {row.project}
                          </Link>
                        )}
                      </div>
                    </div>
                  </TableCell>
                  {columns.map((env) => (
                    <TableCell key={env} className="min-w-0 @max-3xl/main:col-span-2">
                      <div className="min-w-0 @max-3xl/main:mt-2 @max-3xl/main:grid @max-3xl/main:grid-cols-[3.5rem_minmax(0,1fr)] @max-3xl/main:items-center">
                        <span className="@3xl/main:hidden">
                          <EnvironmentBadge environment={env} />
                        </span>
                        {group[env] ? (
                          <EnvironmentCell row={group[env]} select={select} />
                        ) : (
                          <span className="text-xs text-muted-foreground">
                            {service[env] ? "Filtered out" : "Not deployed"}
                          </span>
                        )}
                      </div>
                    </TableCell>
                  ))}
                  <TableCell className="text-right @max-3xl/main:col-start-2 @max-3xl/main:row-start-1">
                    <RowAction group={service} visible={group} select={select} />
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>
      <p role="status" className="text-xs text-muted-foreground">
        {groups.size} {groups.size === 1 ? "service" : "services"} · {rows.length}{" "}
        {rows.length === 1 ? "deployment" : "deployments"}
      </p>
    </>
  )
}
