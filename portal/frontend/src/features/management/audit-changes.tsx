import { ArrowRight } from "lucide-react"
import { Link } from "react-router"

export type AuditEvent = {
  id: string
  actor: string
  username: string
  category: string
  action: string
  target: string
  project: string | null
  occurred_at: string
  changes: Record<string, unknown>
}
function valueText(value: unknown): string {
  if (value == null) return "—"
  if (Array.isArray(value)) return value.map(valueText).join(", ") || "None"
  if (typeof value === "object")
    return (
      Object.entries(value)
        .map(([key, v]) => key + " · " + valueText(v))
        .join(", ") || "—"
    )
  return String(value)
}
export function AuditChanges({ event, users }: { event: AuditEvent; users: Record<string, string> }) {
  const fields = event.changes
  const before = fields.before as Record<string, unknown> | undefined
  const after = fields.after as Record<string, unknown> | undefined
  if (before || after) {
    const members = (v: unknown) => (Array.isArray(v) ? v.map(String) : [])
    const previous = new Set(members(before?.subjects)),
      current = new Set(members(after?.subjects))
    const added = [...current].filter((id) => !previous.has(id))
    const removed = [...previous].filter((id) => !current.has(id))
    const changed = Array.from(new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])).filter(
      (k) => k !== "subjects" && JSON.stringify(before?.[k]) !== JSON.stringify(after?.[k]),
    )
    return (
      <dl className="grid gap-2">
        {changed.map((key) => (
          <div
            key={key}
            className="grid min-w-0 gap-2 border-b py-2 last:border-0 @xl/main:grid-cols-[8rem_minmax(0,1fr)]"
          >
            <dt className="font-medium capitalize">{key.replaceAll("_", " ")}</dt>
            <dd className="grid min-w-0 grid-cols-[1fr_auto_1fr] items-start gap-2 [overflow-wrap:anywhere]">
              <span className="text-muted-foreground">
                <span className="sr-only">Before </span>
                {valueText(before?.[key])}
              </span>
              <ArrowRight aria-hidden className="mt-0.5 size-4 text-muted-foreground" />
              <strong>
                <span className="sr-only">After </span>
                {valueText(after?.[key])}
              </strong>
            </dd>
          </div>
        ))}
        {(
          [
            ["Added", added],
            ["Removed", removed],
          ] as const
        ).map(
          ([label, ids]) =>
            ids.length > 0 && (
              <div key={String(label)} className="flex flex-wrap gap-2">
                <dt className={label === "Added" ? "min-w-24 text-success" : "min-w-24 text-destructive"}>
                  {String(label)} · {ids.length}
                </dt>
                <dd>{ids.map((id) => users[id] ?? id).join(", ")}</dd>
              </div>
            ),
        )}
        {!changed.length && !added.length && !removed.length && <dd>No recorded field differences.</dd>}
      </dl>
    )
  }
  return (
    <dl className="grid gap-3 @xl/main:grid-cols-2">
      {Object.entries(fields).map(([key, value]) => (
        <div key={key} className="min-w-0 rounded-lg border p-3">
          <dt className="mb-1 font-medium capitalize">{key.replaceAll("_", " ")}</dt>
          <dd>
            {key === "operation" && typeof value === "string" ? (
              <Link
                className="text-primary underline"
                to={"/activity?operation=" + encodeURIComponent(value)}
              >
                View activity · {value}
              </Link>
            ) : (
              valueText(value)
            )}
          </dd>
        </div>
      ))}
    </dl>
  )
}
