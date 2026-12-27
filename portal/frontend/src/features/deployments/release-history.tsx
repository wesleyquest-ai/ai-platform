import { CopyButton } from "@/components/operations/copy-button"
import { RelativeTime } from "@/components/common/refresh"
import type { Release } from "./api"

export function ReleaseHistory({ history }: Pick<Release, "history">) {
  return <section className="space-y-2">
    <h3 className="font-medium">Recent deployments · GitOps revisions</h3>
    {!history.length && <p>No history available.</p>}
    <ol className="divide-y">
      {history.map(({ revision, deployed }, i) => {
        const prior = history[i+1]?.revision
        return <li className="space-y-1 py-2" key={revision + "-" + i}>
          <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
            <span className={i === 0 ? "font-semibold text-primary" : "text-muted-foreground"}>
              {i === 0 ? "Latest" : i === 1 ? "Previous" : "Earlier"}
              {revision && prior && (revision === prior ? " · Same revision" : " · Revision changed")}
            </span>
            {deployed && <RelativeTime time={Date.parse(deployed)}/>}
          </div>
          <div className="flex items-center gap-2">
            <code className="min-w-0 break-all text-xs">{revision ?? "—"}</code>
            {revision && <CopyButton text={revision} label="Copy revision"/>}
          </div>
          {deployed && <p className="text-xs text-muted-foreground">{new Date(deployed).toLocaleString()}</p>}
        </li>
      })}
    </ol>
  </section>
}
