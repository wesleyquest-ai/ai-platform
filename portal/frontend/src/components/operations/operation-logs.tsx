import { useEffect, useRef, useState } from "react"
import { Dialog } from "radix-ui"
import { Maximize2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { CopyButton } from "./copy-button"
import type { Operation, Entry } from "./api"
const messages: Record<string, string> = {
  requested: "Request accepted",
  retry: "Cleanup retried",
  stopping: "Workload termination requested",
  drain: "Freeze committed",
  release: "Workloads stopped",
  purge: "Guard release committed",
  verify: "Waiting for namespace and policy removal",
  sync: "Waiting for catalog and quota",
}
const colors = {
  INFO: "text-console-info",
  GIT: "text-console-git",
  WAIT: "text-console-wait",
  WARN: "text-console-warning",
  OK: "text-console-success",
  ERROR: "text-console-error",
}
type Line = { time: string; level: keyof typeof colors; message: string }
function linesFor(e: Entry, op: Operation): Line[] {
  const time = new Date(e.occurred_at).toLocaleTimeString("en-GB")
  const lines: Line[] = []
  if (e.revision) lines.push({ time, level: "GIT", message: e.revision })
  if (op.kind === "service") {
    lines.push({
      time,
      level: e.phase === "done" ? "OK" : e.detail === op.failure ? "ERROR" : "INFO",
      message: e.detail ?? e.phase,
    })
    return lines
  }
  const failure = e.phase !== "requested" && e.detail
  const level = failure
    ? "ERROR"
    : e.phase === "retry"
      ? "WARN"
      : e.phase === "done"
        ? "OK"
        : ["sync", "verify", "stopping"].includes(e.phase)
          ? "WAIT"
          : "INFO"
  const message =
    failure ||
    (e.phase === "done"
      ? op.kind === "delete"
        ? "Cleanup verified"
        : "Catalog and quota verified"
      : (messages[e.phase] ?? e.phase) + (e.detail ? " · " + e.detail : ""))
  lines.push({ time, level, message })
  return lines
}

function Console({ lines, expanded = false }: { lines: Line[]; expanded?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const [follow, setFollow] = useState(true)
  useEffect(() => {
    if (follow && ref.current) ref.current.scrollTop = ref.current.scrollHeight
  }, [follow, lines.length])
  return (
    <>
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
        <label className="mr-auto flex items-center gap-2">
          <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />
          Auto-scroll
        </label>
        <CopyButton
          key={lines.length}
          label="Copy logs"
          text={lines.map((l) => [l.time, l.level, l.message].join("  ")).join("\n")}
        />
        {!expanded && (
          <Dialog.Trigger asChild>
            <Button size="icon" variant="outline" aria-label="Expand logs">
              <Maximize2 />
            </Button>
          </Dialog.Trigger>
        )}
      </div>
      <div
        ref={ref}
        tabIndex={0}
        aria-label="Portal events in local time"
        role="region"
        onScroll={({ currentTarget: t }) => {
          if (t.scrollHeight - t.scrollTop - t.clientHeight > 24) setFollow(false)
        }}
        className="min-h-0 flex-1 overflow-auto overscroll-contain rounded-lg bg-console p-3 font-mono text-xs leading-5 text-console-foreground"
      >
        {!lines.length && "No events recorded."}
        {lines.map(({ time, level, message }, i) => (
          <div key={i} className="grid grid-cols-[8ch_5ch_1fr] gap-2 py-0.5">
            <span className="text-console-muted">{time}</span>
            <span className={colors[level]}>{level}</span>
            <span className="[overflow-wrap:anywhere]" title={level === "GIT" ? message : undefined}>
              {level === "GIT" ? "Commit " + message.slice(0, 8) : message}
            </span>
          </div>
        ))}
      </div>
    </>
  )
}
export function Logs({ events, op }: { events: Entry[]; op: Operation }) {
  const lines = events.flatMap((e) => linesFor(e, op))
  return (
    <Dialog.Root>
      <Console lines={lines} />
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[60] bg-overlay/50" />
        <Dialog.Content className="fixed inset-2 z-[61] flex flex-col rounded-xl bg-card p-4 text-sm sm:inset-[6%]">
          <div className="flex justify-between gap-2">
            <Dialog.Title className="break-all text-lg font-semibold">{op.project} · Logs</Dialog.Title>
            <Dialog.Close asChild>
              <Button variant="ghost" size="icon" aria-label="Close expanded logs">
                <X />
              </Button>
            </Dialog.Close>
          </div>
          <Dialog.Description className="mb-3 text-muted-foreground">
            Portal events · local time
          </Dialog.Description>
          <Console lines={lines} expanded />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
