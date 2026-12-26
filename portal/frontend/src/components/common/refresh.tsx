import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useContext, useEffect, useState } from "react"
import { useIsFetching, useQueryClient } from "@tanstack/react-query"
import { RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { AutoRefresh, dashboardQueries } from "@/lib/dashboard-query"

function Updated({ time }: { time: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 10_000)
    return () => clearInterval(timer)
  }, [])
  const seconds = Math.max(0, Math.floor((now - time) / 1000))
  const age = seconds < 10 ? "just now" : seconds < 60 ? seconds + "s ago" :
    seconds < 3600 ? Math.floor(seconds / 60) + "m ago" : Math.floor(seconds / 3600) + "h ago"
  const date = new Date(time)
  return <time className="text-xs text-muted-foreground" dateTime={date.toISOString()} title={date.toLocaleString()}>
    Updated {age}
  </time>
}

export function Refresh({ updated }: { updated?: number }) {
  const client = useQueryClient()
  const [auto, setAuto] = useContext(AutoRefresh)
  const busy = useIsFetching(dashboardQueries) > 0
  function refresh() {
    void client.refetchQueries(dashboardQueries, { cancelRefetch: false })
  }
  return <div className="flex flex-wrap items-center gap-3">
    {!!updated && <Updated time={updated} />}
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
