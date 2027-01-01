import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useContext, useSyncExternalStore } from "react"
import { useIsFetching, useQueryClient } from "@tanstack/react-query"
import { RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { AutoRefresh, dashboardQueries } from "@/lib/dashboard-query"

const listeners = new Set<() => void>()
let timer: ReturnType<typeof setInterval>
let currentTime = Date.now()
function subscribe(listener: () => void) {
  if (!listeners.size) {
    currentTime = Date.now()
    timer = setInterval(() => {
      currentTime = Date.now()
      listeners.forEach(notify => notify())
    }, 10_000)
  }
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (!listeners.size) clearInterval(timer)
  }
}

export function RelativeTime({ time, prefix = "" }: { time: number; prefix?: string }) {
  const now = useSyncExternalStore(subscribe, () => currentTime)
  const seconds = Math.max(0, Math.floor((now - time) / 1000))
  const age = seconds < 10 ? "just now" : seconds < 60 ? seconds + "s ago" :
    seconds < 3600 ? Math.floor(seconds / 60) + "m ago" : seconds < 86400 ? Math.floor(seconds / 3600) + "h ago" : Math.floor(seconds / 86400) + "d ago"
  const date = new Date(time)
  if (!Number.isFinite(date.getTime())) return <>—</>
  return <time className="text-xs text-muted-foreground" dateTime={date.toISOString()} title={date.toLocaleString()}>
    {prefix}{age}
  </time>
}

export function Refresh({ updated, compact = true }: { updated?: number; compact?:boolean }) {
  const client = useQueryClient()
  const [auto, setAuto] = useContext(AutoRefresh)
  const busy = useIsFetching(dashboardQueries) > 0
  function refresh() {
    void client.refetchQueries(dashboardQueries, { cancelRefetch: false })
  }
  return <div className={"flex flex-wrap items-center gap-3" + (compact ? " max-sm:[&>time]:sr-only" : "")}>
    {!!updated && <RelativeTime time={updated} prefix="Updated " />}
    <label className="flex cursor-pointer items-center gap-2 text-sm">
      <input type="checkbox" aria-label="Auto-refresh" checked={auto} onChange={event => setAuto(event.target.checked)}
        className="peer sr-only" />
      <span aria-hidden className="flex h-5 w-9 items-center rounded-full bg-muted-foreground p-0.5 peer-checked:justify-end peer-checked:bg-primary peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2">
        <span className="size-4 rounded-full bg-background shadow-sm" />
      </span>
      Auto
    </label>
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="outline" size="icon" aria-label="Refresh" onClick={refresh} disabled={busy}>
          <RefreshCw className={busy ? "animate-spin motion-reduce:animate-none" : undefined} aria-hidden />
        </Button>
      </TooltipTrigger>
      <TooltipContent>Refresh now</TooltipContent>
    </Tooltip>
  </div>
}
