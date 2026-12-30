import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { QuotaMeter, ResourceLabel } from "@/components/common/resource-meter"
import { amount, quotaValues } from "@/lib/quota"
import { metrics, type Entry, type Quota } from "./quota-metrics"

function QuotaValue({ entry }: { entry?: Entry }) {
  if (!entry) return <>—</>
  const { resource } = entry
  const { used, hard } = quotaValues(entry)
  return (
    <div className="min-w-28 max-w-64 space-y-1 tabular-nums">
      <div>
        {amount(resource, used)} <span className="text-muted-foreground">/ {amount(resource, hard)}</span>
      </div>
      <QuotaMeter label={resource + " quota used"} resource={resource} used={used} hard={hard} />
    </div>
  )
}

function Remaining({ entry }: { entry?: Entry }) {
  if (!entry) return <>—</>
  const { remaining } = quotaValues(entry)
  if (remaining == null) return <span className="text-muted-foreground">Usage unavailable</span>
  if (!remaining) return <span className="text-destructive">Quota reached</span>
  return <>{amount(entry.resource, remaining)}</>
}

export function QuotaTable({ quota }: { quota: Quota }) {
  const entries = new Map(quota.entries.map((e) => [e.resource, e]))
  const rows = [...metrics, { key: "nvidia.com/gpu", label: "GPU" }].flatMap(({ key, label }) => {
    const request = entries.get("requests." + key) ?? entries.get(key)
    const limit = entries.get("limits." + key)
    return request || limit ? [{ key, label, request, limit }] : []
  })
  if (!rows.length) return null
  return (
    <Table aria-label={"Resource quotas for " + quota.name}>
      {quota.name !== "project-capacity" && (
        <caption className="caption-top break-all px-5 py-2 text-left">{quota.name}</caption>
      )}
      <TableHeader>
        <TableRow>
          {["Resource", "Requests", "Limits", "Remaining requests"].map((title) => (
            <TableHead key={title} scope="col" className="px-5">
              {title}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map(({ key, label, request, limit }) => (
          <TableRow key={key}>
            <TableCell className="px-5">
              <ResourceLabel resource={key}>{label}</ResourceLabel>
            </TableCell>
            <TableCell className="px-5 py-3">
              <QuotaValue entry={request} />
            </TableCell>
            <TableCell className="px-5 py-3">
              <QuotaValue entry={limit} />
            </TableCell>
            <TableCell className="px-5 tabular-nums">
              <Remaining entry={request} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
