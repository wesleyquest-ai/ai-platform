import { RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"

export function Refresh({ busy, refresh, updated }: { busy: boolean; refresh: () => void; updated?: number }) {
  return <div className="flex flex-wrap items-center gap-3">
    {!!updated && <time className="text-xs text-muted-foreground" dateTime={new Date(updated).toISOString()}>
      Updated {new Date(updated).toLocaleTimeString("en")}
    </time>}
    <Button variant="outline" onClick={refresh} disabled={busy}>
      <RefreshCw className={busy ? "animate-spin motion-reduce:animate-none" : undefined} aria-hidden />Refresh
    </Button>
  </div>
}
