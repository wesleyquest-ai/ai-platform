import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Download, ScrollText } from "lucide-react"
import { Choice, choices, SearchField } from "@/components/common/filters"
import { ErrorState, LoadingState } from "@/components/common/feedback"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet"
import { apiQuery } from "@/lib/api"
import { sessionQuery } from "@/features/auth/api"

type Props = { project: string; pod: string; production?: boolean }
type Snapshot = { containers: string[]; container: string; text: string; notice: string | null }

export function PodLogs({ project, pod, production = false }: Props) {
  const user = useQuery(sessionQuery).data?.user
  const role = user?.roles[project]
  if (!user || !(user.admin || role === "owner" || (!production && role === "developer"))) return null
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button type="button" size="sm" variant="outline" aria-label={"Logs for " + pod}>
          <ScrollText />
          Logs
        </Button>
      </SheetTrigger>
      <SheetContent className="w-full gap-3 p-4 sm:max-w-3xl">
        <SheetTitle>Pod logs</SheetTitle>
        <SheetDescription className="break-all">
          {project} · {production ? "Production" : "Development"} · {pod}
        </SheetDescription>
        <LogView key={project + ":" + pod} project={project} pod={pod} production={production} />
      </SheetContent>
    </Sheet>
  )
}

export function LogView({ project, pod, production, previous = false }: Props & { previous?: boolean }) {
  const [container, setContainer] = useState("")
  const [source, setSource] = useState(previous ? "previous" : "current")
  const [live, setLive] = useState(true)
  const [search, setSearch] = useState("")
  const params = new URLSearchParams({
    environment: production ? "prod" : "dev",
    previous: String(source === "previous"),
  })
  if (container) params.set("container", container)
  const path =
    "/projects/" + encodeURIComponent(project) + "/pods/" + encodeURIComponent(pod) + "/logs?" + params
  const query = useQuery({
    ...apiQuery<Snapshot>(path),
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchInterval: (q) => (live && source === "current" && !q.state.error ? 5000 : false),
  })
  const data = query.isError ? undefined : query.data
  const lines = (data?.text.trimEnd() || "")
    .split("\n")
    .filter((line) => line && line.toLowerCase().includes(search.toLowerCase()))
  const text = lines.join("\n")
  function download() {
    const url = URL.createObjectURL(new Blob([text + "\n"], { type: "text/plain" }))
    const link = document.createElement("a")
    link.href = url
    link.download = [pod, data?.container, source].join("-") + ".log"
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {data && (
          <Choice
            label="Container"
            options={choices(data.containers)}
            value={data.container}
            onChange={setContainer}
          />
        )}
        <Choice
          label="Log source"
          options={[
            ["current", "Current"],
            ["previous", "Previous"],
          ]}
          value={source}
          onChange={setSource}
        />
        {source === "current" && (
          <Button
            variant="outline"
            onClick={() => {
              if (!live) void query.refetch()
              setLive(!live)
            }}
          >
            {live ? "Pause" : "Resume"}
          </Button>
        )}
        <Button className="ml-auto" variant="outline" onClick={download} disabled={!text}>
          <Download />
          Save visible
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <SearchField label="Search log lines" value={search} onChange={setSearch} />
        <Button variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
          Refresh
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Latest 300 lines · Up to 64 KiB ·{" "}
        {source === "previous"
          ? "Previous instance"
          : query.isError
            ? "Refresh stopped"
            : live
              ? "Live · 5s"
              : "Paused"}
        {data && " · " + lines.length + " visible · " + new Date(query.dataUpdatedAt).toLocaleTimeString()}
      </p>
      {query.isPending ? (
        <LoadingState />
      ) : query.isError ? (
        <ErrorState error={query.error} retry={() => void query.refetch()} />
      ) : (
        <pre
          tabIndex={0}
          aria-label="Container output"
          className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap rounded-lg bg-console p-3 font-mono text-xs leading-5 break-all text-console-foreground"
        >
          {text || data?.notice || (search ? "No matching lines." : "No log output yet.")}
        </pre>
      )}
      <p className="text-xs text-muted-foreground">Logs may contain sensitive data. Review before sharing.</p>
    </>
  )
}
