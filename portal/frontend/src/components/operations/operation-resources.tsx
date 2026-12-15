import { CopyButton } from "./copy-button"
import type { Operation } from "./api"
export function Resources({ op }: { op: Operation }) {
  const id = op.project
  if (!/^project-[a-z0-9-]+$/.test(id)) return null
  const commands = [
    "kubectl get namespace " + id,
    "kubectl -n " + id + " get resourcequota,limitrange,networkpolicy",
    "kubectl -n " + id + " get deploy,sts,ds,rs,jobs,cronjobs,pods,pvc",
    "kubectl -n argocd get application " + id + "-policies",
  ]
  return (
    <div className="space-y-3">
      <p>Read-only checks. Confirm your kubectl context before running these in your terminal.</p>
      {op.kind === "delete" && <p>After cleanup, missing resources are expected.</p>}
      {commands.map((text) => (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3" key={text}>
          <code className="min-w-0 flex-1 text-xs [overflow-wrap:anywhere]">{text}</code>
          <CopyButton text={text} label="Copy" />
        </div>
      ))}
    </div>
  )
}
