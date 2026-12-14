import { useQuery } from "@tanstack/react-query"
import { ExternalLink } from "lucide-react"
import { ErrorState, LoadingState } from "@/components/common/feedback"
import { apiQuery } from "@/lib/api"

type Commit = {
  title: string
  sha: string
  url: string
  committed_at: string
  author: string
  recorded_subject: string | null
}

export function ProjectHistory() {
  const query = useQuery({ ...apiQuery<Commit[]>("/admin/projects/history"), refetchOnMount: "always" })
  return <section id="project-history" aria-label="Project change history" className="rounded-xl border bg-card p-5">
    <h2 className="font-semibold">Project change history</h2>
    <p className="mt-1 text-sm text-muted-foreground">Latest 20 commits to project definitions on main. Select a commit to review its changes.</p>
    {query.isPending && <LoadingState />}
    {query.isError && <ErrorState error={query.error} retry={() => void query.refetch()} />}
    {query.data?.length === 0 && <p className="mt-4 text-sm">No changes recorded.</p>}
    <ul className="mt-3 max-h-80 divide-y overflow-auto">
      {query.data?.map(item => <li key={item.sha} className="flex flex-wrap items-center justify-between gap-2 py-3 pr-3 text-sm">
        <div className="min-w-0 break-words">
          <p className="font-medium">{item.title}</p>
          <p className="text-xs text-muted-foreground">
            <time dateTime={item.committed_at}>{new Date(item.committed_at).toLocaleString()}</time>
            {" · "}{item.author}{item.recorded_subject && " · Recorded operator ID " + item.recorded_subject}
          </p>
        </div>
        <a className="inline-flex items-center gap-1 font-mono text-primary underline" href={item.url} target="_blank" rel="noreferrer">
          {item.sha.slice(0,8)} <ExternalLink className="size-3" />
        </a>
      </li>)}
    </ul>
  </section>
}
