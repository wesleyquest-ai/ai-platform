import { ArrowUpRight, Box, ChevronRight } from "lucide-react"
import { Link } from "react-router"
import { EnvironmentBadge } from "@/components/common/environment-badge"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { attention, type Release } from "./api"
import { Promote } from "./promotion"
import { imageVersion, ReleaseStatus } from "./release-status"
import { modeName } from "./service-exposure"

type Group = { dev?: Release; prod?: Release }
type Select = (row: Release) => void

function priority(row?: Release) {
  return !row ? 3 : attention(row) ? 0 : row.health === "Progressing" ? 1 : 2
}

function primary({ dev, prod }: Group) {
  if (prod && attention(prod)) return prod
  return priority(prod) < priority(dev) ? prod! : dev!
}

function EnvironmentCell({ row, select }: { row: Release; select: Select }) {
  const version = row.images[0] ? imageVersion(row.images[0]) : "Pending image"
  const access = row.exposure === "public" ? "Public" : modeName(row.exposure)
  return <div className="flex min-w-0 items-center gap-1">
    <button type="button" onClick={() => select(row)}
      aria-label={[row.service, row.environment, row.health, row.sync, row.operation, version,
        row.ready != null && row.desired != null && row.ready + "/" + row.desired + " ready"].filter(Boolean).join(" ")}
      className="focus-ring flex min-h-9 min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded text-left hover:underline">
      <span title={row.images.join(", ")} className="max-w-full truncate text-sm font-semibold">
        {version}{row.images.length > 1 && " +" + (row.images.length - 1)}
      </span>
      <ReleaseStatus row={row} />
    </button>
    {row.external_url && <a className="focus-ring inline-flex shrink-0 items-center gap-0.5 rounded p-1 text-xs text-primary hover:bg-accent"
      href={row.external_url} target="_blank" rel="noopener noreferrer"
      aria-label={`Open ${row.service} ${row.environment} · ${access}`} title={access}>
      {row.exposure === "public" && "Public"}<ArrowUpRight className="size-4" />
    </a>}
  </div>
}

function RowAction({ group, visible, select }: { group: Group; visible: Group; select: Select }) {
  const row = primary(group)
  if (attention(row)) return <Button size="sm" variant="outline" className="border-destructive/30 text-destructive hover:bg-destructive-subtle hover:text-destructive"
    onClick={() => select(row)}>Inspect{row !== visible.dev && row !== visible.prod && " " + row.environment.toUpperCase()} <ChevronRight /></Button>
  const { dev, prod } = group
  if (dev && prod && dev.images.length > 0 && dev.images.length === prod.images.length &&
    dev.images.every((image, i) => image === prod.images[i]) && prod.health === "Healthy") {
    return <span className="text-xs text-muted-foreground">Same image</span>
  }
  if (prod?.health === "Progressing" || prod?.operation === "Running") return <span className="text-xs text-processing">PROD updating</span>
  return dev && dev.health !== "Progressing" && dev.operation !== "Running" ? <Promote row={dev} /> : null
}

export function ServiceTable({ rows, all, select, project, environment }: {
  rows: Release[]; all: Release[]; select: Select; project?: string; environment: string
}) {
  function grouped(releases: Release[]) {
    const groups = new Map<string, Group>()
    for (const row of releases) {
      const key = row.project + "/" + row.service
      groups.set(key, { ...groups.get(key), [row.environment]: row })
    }
    return groups
  }
  const groups = grouped(rows)
  const complete = grouped(all)
  const columns = (["dev", "prod"] as const).filter(env => !environment || env === environment)
  const sorted = [...groups].sort(([a], [b]) => priority(primary(complete.get(a)!)) - priority(primary(complete.get(b)!)))
  return <>
    <div className="overflow-hidden rounded-xl border bg-card">
      <Table className="table-fixed @max-3xl/main:block [&_td]:whitespace-normal [&_td]:[overflow-wrap:anywhere]">
        <TableHeader className="bg-muted/40 @max-3xl/main:sr-only">
          <TableRow className="[&_th]:px-4 [&_th]:text-xs [&_th]:text-muted-foreground">
            <TableHead className="w-[26%]">Service</TableHead>
            {columns.map(env => <TableHead key={env}>
              <span className="flex items-center gap-2"><EnvironmentBadge environment={env} />{env === "dev" ? "Development" : "Production"}</span>
            </TableHead>)}
            <TableHead className="w-40 text-right">Action</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody className="@max-3xl/main:block">{sorted.map(([key, group]) => {
          const service = complete.get(key) ?? group
          const row = primary(service)
          return <TableRow key={key} className={"@max-3xl/main:grid @max-3xl/main:grid-cols-[minmax(0,1fr)_auto] @max-3xl/main:p-3 [&_td]:p-0 @3xl/main:[&_td]:p-4 " +
            (attention(row) ? "bg-destructive-subtle/50 shadow-[inset_3px_0_var(--destructive)]" : "")}>
            <TableCell className="min-w-0">
              <div className="flex items-center gap-3">
                <span className="hidden size-8 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground @4xl/main:grid"><Box className="size-4" /></span>
                <div className="min-w-0">
                  <button className="focus-ring text-left font-semibold hover:text-primary hover:underline" onClick={() => select(primary(group))}>{row.service}</button>
                  {!project && <Link className="mt-0.5 block text-xs text-muted-foreground hover:underline" to={"/projects/"+row.project+"/deployments"}>{row.project}</Link>}
                </div>
              </div>
            </TableCell>
            {columns.map(env => <TableCell key={env} className="min-w-0 @max-3xl/main:col-span-2">
              <div className="min-w-0 @max-3xl/main:mt-2 @max-3xl/main:grid @max-3xl/main:grid-cols-[3.5rem_minmax(0,1fr)] @max-3xl/main:items-center">
                <span className="@3xl/main:hidden"><EnvironmentBadge environment={env} /></span>
                {group[env] ? <EnvironmentCell row={group[env]} select={select} /> :
                  <span className="text-xs text-muted-foreground">{service[env] ? "Filtered out" : "Not deployed"}</span>}
              </div>
            </TableCell>)}
            <TableCell className="text-right @max-3xl/main:col-start-2 @max-3xl/main:row-start-1">
              <RowAction group={service} visible={group} select={select} />
            </TableCell>
          </TableRow>
        })}</TableBody>
      </Table>
    </div>
    <p role="status" className="text-xs text-muted-foreground">{groups.size} {groups.size === 1 ? "service" : "services"} · {rows.length} {rows.length === 1 ? "deployment" : "deployments"}</p>
  </>
}
