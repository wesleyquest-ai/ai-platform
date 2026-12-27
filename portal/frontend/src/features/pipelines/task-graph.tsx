import { useId, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { GitBranch } from "lucide-react"
import { apiQuery } from "@/lib/api"
import { Button } from "@/components/ui/button"
import { QueryFeedback } from "@/components/common/feedback"
import { State } from "./pipeline-state"

type Node = { id: string; next: string[] }
type Task = { id: string; state: string }
function layout(nodes: Node[]) {
  const remaining = new Map(nodes.map((n) => [n.id, 0]))
  for (const n of nodes)
    for (const id of n.next) {
      if (!remaining.has(id)) return null
      remaining.set(id, remaining.get(id)! + 1)
    }
  const levels: Node[][] = []
  while (remaining.size) {
    const level = nodes.filter((n) => remaining.get(n.id) === 0)
    if (!level.length) return null
    for (const n of level) {
      remaining.delete(n.id)
      for (const id of n.next) remaining.set(id, remaining.get(id)! - 1)
    }
    levels.push(level)
  }
  const width = Math.max(1, ...levels.map((l) => l.length)) * 146
  const points = levels.flatMap((level, y) =>
    level.map((n, i) => ({ ...n, x: width / 2 + (i - (level.length - 1) / 2) * 146, y: y * 96 })),
  )
  return { width, height: Math.max(1, levels.length) * 96 - 30, points }
}
function Graph({ nodes, tasks }: { nodes: Node[]; tasks: Task[] }) {
  const arrow = useId()
  const graph = layout(nodes)
  if (!graph) return <p>Incomplete dependencies. Check the current DAG.</p>
  if (!nodes.length) return <p>No tasks registered.</p>
  const byId = new Map(graph.points.map((n) => [n.id, n]))
  const edges = graph.points.flatMap((a) => a.next.map((id) => ({ a, b: byId.get(id)! })))
  const width = graph.width + (edges.some(({ a, b }) => b.y - a.y > 96) ? 18 : 0)
  return (
    <div className="max-h-80 overflow-auto" tabIndex={0} role="region" aria-label="DAG dependencies">
      <div className="relative mx-auto" style={{ width, height: graph.height }}>
        <svg aria-hidden width={width} height={graph.height} className="absolute text-muted-foreground">
          <defs>
            <marker id={arrow} markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
              <path d="M0 0L6 3L0 6Z" fill="currentColor" />
            </marker>
          </defs>
          {edges.map(({ a, b }) => {
            const path =
              b.y - a.y > 96
                ? `M${a.x} ${a.y + 66}v10H${width - 8}V${b.y - 16}H${b.x}V${b.y - 2}`
                : `M${a.x} ${a.y + 66} C${a.x} ${a.y + 89} ${b.x} ${b.y - 26} ${b.x} ${b.y - 2}`
            return (
              <path
                key={a.id + ":" + b.id}
                d={path}
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
                markerEnd={"url(#" + arrow + ")"}
              />
            )
          })}
        </svg>
        {graph.points.map((n) => {
          const states = tasks.filter((t) => t.id === n.id).map((t) => t.state)
          const state = states.includes("failed")
            ? "failed"
            : new Set(states).size > 1
              ? "mixed"
              : (states[0] ?? "unknown")
          return (
            <div
              key={n.id}
              aria-label={
                n.id + " · " + state + " · " + (n.next.length ? "Next " + n.next.join(", ") : "End")
              }
              title={n.id}
              className={
                "absolute grid items-center rounded-lg border bg-card px-2 py-1 " +
                (state === "failed" ? "border-destructive" : "")
              }
              style={{ left: n.x - 68, top: n.y, width: 136, height: 66 }}
            >
              <strong className="line-clamp-2 break-all font-medium">{n.id}</strong>
              <State state={state} />
            </div>
          )
        })}
      </div>
    </div>
  )
}
export function TaskGraph({ base, tasks }: { base: string; tasks: Task[] }) {
  const [open, toggle] = useState(false)
  const query = useQuery({
    ...apiQuery<{ nodes: Node[] }>(base + "/graph"),
    enabled: open,
    retry: false,
    staleTime: 30000,
  })
  return (
    <div>
      <Button variant="outline" size="sm" aria-expanded={open} onClick={() => toggle(!open)}>
        <GitBranch />
        Task flow
      </Button>
      {open && (
        <div className="mt-2 min-w-0 space-y-2 rounded-lg bg-muted/50 p-2 text-xs">
          <p className="text-muted-foreground">Current DAG · Selected run states</p>
          {query.data && tasks.some((t) => !query.data.nodes.some((n) => n.id === t.id)) && (
            <p role="status" className="text-warning">
              Some run tasks are missing from the current DAG. See the task list for this run.
            </p>
          )}
          <QueryFeedback query={query} />
          {query.data && <Graph nodes={query.data.nodes} tasks={tasks} />}
        </div>
      )}
    </div>
  )
}
