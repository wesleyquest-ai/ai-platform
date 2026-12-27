import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { ArrowRight, GitBranch } from "lucide-react"
import { apiQuery } from "@/lib/api"
import { Button } from "@/components/ui/button"
import { QueryFeedback } from "@/components/common/feedback"

type Node = { id: string; next: string[] }
export function TaskGraph({ base, tasks }: { base: string; tasks: { id: string; state: string }[] }) {
  const [open, setOpen] = useState(false)
  const query = useQuery({
    ...apiQuery<{ nodes: Node[] }>(base + "/graph"),
    enabled: open,
    retry: false,
    staleTime: 30000,
  })
  function label(id: string) {
    const states = tasks.filter((t) => t.id === id).map((t) => t.state)
    const state = states.includes("failed")
      ? "failed"
      : states.length === 1
        ? states[0]
        : states.length
          ? states.length + " instances"
          : ""
    return (
      <span className="grid min-w-0 gap-1 rounded-md border bg-card p-2">
        <strong className="break-all font-medium">{id}</strong>
        <span className={state === "failed" ? "text-destructive" : "text-muted-foreground"}>{state}</span>
      </span>
    )
  }
  return (
    <div>
      <Button variant="outline" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
        <GitBranch />
        Task flow
      </Button>
      {open && (
        <div className="mt-2 max-h-72 space-y-2 overflow-y-auto rounded-lg bg-muted/50 p-2 text-xs">
          <p className="text-muted-foreground">Current DAG · Selected run states</p>
          <QueryFeedback query={query} />
          {query.data?.nodes
            .filter((node) => node.next.length || !query.data.nodes.some((n) => n.next.includes(node.id)))
            .map((node) => (
              <div key={node.id} className="grid grid-cols-[minmax(0,1fr)_1rem_minmax(0,1fr)] items-center gap-2">
                {label(node.id)}
                {node.next.length > 0 && (
                  <>
                    <ArrowRight size={14} />
                    <div className="grid gap-1">
                      {node.next.map((id) => (
                        <div key={id}>{label(id)}</div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            ))}
        </div>
      )}
    </div>
  )
}
