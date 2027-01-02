import { formatDateTime } from "@/lib/datetime"
import { CopyButton } from "@/components/operations/copy-button"
import { RelativeTime } from "@/components/common/refresh"
import type { Release } from "./api"

import type { ReactNode } from "react"

export function ReleaseHistory({
  history,
  changes,
}: {
  history: Release["history"]
  changes: { id: string; revision?: string; started_at: string; content: ReactNode }[]
}) {
  const pending = new Set(changes)
  const rows = history.map(({ revision, deployed }, i) => {
    const prior = history[i + 1]?.revision
    // A retry can share a commit with an earlier request. Keep ambiguous records separate.
    const matching = revision ? changes.filter((c) => c.revision === revision) : []
    const change =
      matching.length === 1 && history.filter((h) => h.revision === revision).length === 1
        ? matching[0]
        : undefined
    if (change) pending.delete(change)
    return {
      key: "git-" + i,
      time: Date.parse(deployed ?? change?.started_at ?? "") || 0,
      content: (
        <>
          <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
            <span className={i === 0 ? "font-semibold text-primary" : "text-muted-foreground"}>
              {i === 0 ? "Latest" : i === 1 ? "Previous" : "Earlier"}
              {revision && prior && (revision === prior ? " · Same revision" : " · Revision changed")}
            </span>
            {deployed && <RelativeTime time={Date.parse(deployed)} />}
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">GitOps</span>
            <code title={revision ?? undefined} className="min-w-0 break-all text-xs">
              {revision && /^[a-f0-9]{40}$/.test(revision) ? revision.slice(0, 12) : (revision ?? "—")}
            </code>
            {revision && <CopyButton text={revision} label="Copy revision" />}
          </div>
          {deployed && <p className="text-xs text-muted-foreground">{formatDateTime(deployed)}</p>}

          {change?.content}
        </>
      ),
    }
  })
  for (const op of pending)
    rows.push({ key: op.id, time: Date.parse(op.started_at) || 0, content: <>{op.content}</> })
  return (
    <section className="space-y-2">
      <h3 className="font-medium">Deployment history</h3>
      {history[1]?.revision && history[0]?.revision && history[0].revision !== history[1].revision && (
        <details className="rounded-md border p-2 text-xs">
          <summary className="cursor-pointer">Compare revisions</summary>
          {[history[1], history[0]].map((entry, index) => (
            <div className="mt-2 grid gap-1" key={index}>
              <span className="text-muted-foreground">
                {index ? "Latest" : "Previous"} ·{" "}
                {entry.deployed && formatDateTime(entry.deployed)}
              </span>
              <code className="break-all">{entry.revision}</code>
            </div>
          ))}
        </details>
      )}
      {!rows.length && <p>No history available.</p>}
      <ol className="divide-y">
        {rows
          .sort((a, b) => b.time - a.time)
          .map((r) => (
            <li key={r.key} className="space-y-1 py-3 text-xs">
              {r.content}
            </li>
          ))}
      </ol>
    </section>
  )
}
