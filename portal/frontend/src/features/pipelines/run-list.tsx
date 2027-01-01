import { formatDateTime } from "@/lib/datetime"
import { Pagination } from "@/components/common/pagination"
import { State, elapsed } from "./pipeline-state"
import type { History } from "./run-policy"

export function RunList({
  data,
  selected,
  openRun,
  runPage,
  goPage,
}: {
  data: History
  selected: string
  openRun: (id: string) => void
  runPage: number
  goPage: (page: number) => void
}) {
  return (
    <section aria-label="Runs" className="grid divide-y">
      {data.runs.map((item) => (
        <button
          key={item.id}
          aria-pressed={selected === item.id}
          onClick={() => openRun(item.id)}
          className="grid w-full gap-1 px-4 py-3 text-left text-sm hover:bg-muted/50 aria-pressed:bg-accent @xl:grid-cols-3"
        >
          <span>{formatDateTime(item.time)}</span>
          <span className="text-xs capitalize text-muted-foreground">
            {item.id.startsWith("portal__") ? "Portal" : item.type?.replaceAll("_", " ")}
          </span>
          <span className="flex justify-between text-xs text-muted-foreground">
            <State state={item.state} />
            {elapsed(item.duration)}
          </span>
        </button>
      ))}
      {(runPage > 1 || data.more) && (
        <div className="flex items-center justify-end gap-2 p-2 text-sm">
          <Pagination page={runPage} more={data.more} go={goPage} />
        </div>
      )}
    </section>
  )
}
