import {RelativeTime} from "@/components/common/refresh"
import { CircleAlert, CircleCheck, LoaderCircle } from "lucide-react"
import { elapsed, type Operation } from "@/components/operations/api"
import { operationStatus,operationLabels } from "@/components/operations/labels"

export const columns =
  "grid grid-cols-[minmax(0,1fr)_6.25rem] @sm/list:grid-cols-[minmax(0,1fr)_7rem_4rem] @3xl/list:grid-cols-[minmax(0,1.3fr)_7rem_minmax(0,1fr)_10rem_4rem] items-center gap-2 px-4"

const indicators = {
  Unconfirmed:[CircleAlert,"text-warning"],
  Failed: [CircleAlert, "text-destructive"],
  Running: [LoaderCircle, "text-processing motion-safe:animate-spin"],
  Succeeded: [CircleCheck, "text-success"],
} as const

function ActivityRow({
  op,
  now,
  active,
  showProject,
  select,
}: {
  op: Operation
  now: number
  active: boolean
  showProject: boolean
  select: () => void
}) {
  const { title, target } = operationLabels(op)
  const context = showProject && (op.kind === "service" || op.kind === "pipeline" || op.kind === "workspace") ? op.project : ""
  const start = new Date(op.started_at).toLocaleString("en", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
  const duration = elapsed(op.started_at, op.status === "Running" ? now : op.updated_at)
  const [Icon, tone] = indicators[op.status]
  const label = [title, target, context, operationStatus(op), op.username, start].filter(Boolean).join(" · ")
  return (
    <button
      data-split-item
      aria-pressed={active}
      aria-label={label}
      title={label}
      onClick={select}
      className={
        columns +
        " w-full border-b py-3 text-left hover:bg-muted/50 focus-visible:outline-offset-[-3px] aria-pressed:bg-primary/10 aria-pressed:shadow-[inset_3px_0_var(--primary)]"
      }
    >
      <span className="min-w-0">
        <span className="block truncate font-medium">{title}</span>
        <span className="block truncate text-xs text-muted-foreground">
          <span>{target}</span>
          {context && " · " + context}
        </span>
      </span>
      <span className="text-xs">
        <span className="flex items-center gap-1.5">
          <Icon aria-hidden className={"size-3.5 " + tone} />
          {operationStatus(op)}
        </span>
        <span className="block pl-5 text-muted-foreground tabular-nums @sm/list:hidden">{duration}</span>
      </span>
      <span className="hidden truncate text-muted-foreground @3xl/list:block">{op.username}</span>
      <span className="hidden @3xl/list:block"><RelativeTime time={Date.parse(op.started_at)}/></span>
      <span className="hidden text-right tabular-nums @sm/list:block">{duration}</span>
    </button>
  )
}

function sameTarget(a: Operation, b: Operation) {
  if (a.project !== b.project || a.kind !== b.kind) return false
  if (a.kind === "workspace") return !!a.workspace_id && a.workspace_id === b.workspace_id
  if (a.kind === "service") return !!a.service && a.service === b.service && a.environment === b.environment
  return false
}
export function ActivityList({
  items,
  now,
  id,
  showProject,
  select,
}: {
  items: Operation[]
  now: number
  id: string | null
  showProject: boolean
  select: (value: string) => void
}) {
  const groups: Operation[][] = []
  for (const item of items) {
    const group = groups.at(-1)
    if (group && sameTarget(group[0], item)) group.push(item)
    else groups.push([item])
  }
  return groups.map((group) => {
    const first = group[0]
    const rows = group.map((op) => (
      <ActivityRow
        key={op.id}
        op={op}
        now={now}
        active={op.id === id}
        showProject={showProject}
        select={() => select(op.id)}
      />
    ))
    if (group.length === 1) return rows[0]
    return (
      <section key={first.id} className="border-l-2 border-primary/40">
        <div className="bg-muted/40 px-4 py-1 text-xs text-muted-foreground">
          {operationLabels(first).target} · {group.length} operations
        </div>
        {rows}
      </section>
    )
  })
}
