import { EnvironmentTable, EnvironmentValue, Comparison, envs } from "@/components/common/environment-table"
import { ArrowUpRight, Box, ChevronRight } from "lucide-react"
import { RelativeTime } from "@/components/common/refresh"
import { Pin } from "@/components/common/pin"
import type { usePins } from "@/hooks/use-preference"
import { Link } from "react-router"

import { Button } from "@/components/ui/button"
import { TableCell, TableRow } from "@/components/ui/table"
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
        data-resource-key={row.application}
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
        {row.history[0]?.deployed && (
          <RelativeTime prefix="Deployed " time={Date.parse(row.history[0].deployed)} />
        )}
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
        data-resource-key={row.application}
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
    dev.images.slice().sort().join(",") === prod.images.slice().sort().join(",") &&
    prod.health === "Healthy"
  ) {
    return visible.dev && visible.prod ? null : (
      <span className="text-xs text-muted-foreground">Same image</span>
    )
  }
  return dev ? <Promote row={dev} /> : null
}

export function ServiceTable({
  bookmarks,
  rows,
  sort,
  all,
  select,
  project,
  environment,
}: {
  bookmarks:ReturnType<typeof usePins>
  sort: string
  rows: Release[]
  all: Release[]
  select: Select
  project?: string
  environment: string
}) {
  const { pins, toggle } = bookmarks
  const { groups, complete, sorted } = groupServices(rows, all, pins, sort)
  const columns = envs.filter((env) => !environment || env === environment)
  return (
    <>
      <EnvironmentTable title="Service" columns={columns} actions>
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
                      data-resource-key={key}
                      onClick={() => select(primary(group))}
                    >
                      {row.service}
                    </button>
                    {!project && (
                      <Link
                        className="mt-0.5 block text-xs text-muted-foreground hover:underline"
                        to={"/projects/" + row.project + "/deployments"}
                      >
                        {row.project}
                      </Link>
                    )}
                    {!environment && (service.prod || service.dev?.production_configured) && (
                      <Comparison
                        dev={service.dev?.images.slice().sort().join(", ")}
                        prod={service.prod?.images.slice().sort().join(", ")}
                        first={!service.prod && !!service.dev?.production_configured}
                      />
                    )}
                  </div>
                </div>
              </TableCell>
              {columns.map((env) => (
                <TableCell key={env} className="min-w-0 @max-3xl/main:col-span-2">
                  <EnvironmentValue env={env}>
                    {group[env] ? (
                      <EnvironmentCell row={group[env]} select={select} />
                    ) : (
                      <span className="text-xs text-muted-foreground">
                        {service[env] ? "Filtered out" : "Not deployed"}
                      </span>
                    )}
                  </EnvironmentValue>
                </TableCell>
              ))}
              <TableCell data-row-action className="text-right @max-3xl/main:col-start-2 @max-3xl/main:row-start-1">
                <RowAction group={service} visible={group} select={select} />
              </TableCell>
            </TableRow>
          )
        })}
      </EnvironmentTable>
      <p role="status" className="text-xs text-muted-foreground">
        {groups.size} {groups.size === 1 ? "service" : "services"} · {rows.length}{" "}
        {rows.length === 1 ? "deployment" : "deployments"}
      </p>
    </>
  )
}
