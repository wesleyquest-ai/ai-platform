import { useState } from "react"
import { Link } from "react-router"
import { QueryFeedback } from "@/components/common/feedback"
import { ProjectAction } from "@/components/common/project-action"
import { Card } from "@/components/ui/card"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { mineQuery, type Workspace } from "../workspaces/api"
import { recentWorkspace, Workspaces } from "../workspaces/workspace-list"

type Project = { id: string; name: string }

export function WorkspaceSummary({ userId, eligible, managed }: {
  userId: string; eligible: Project[]; managed: Project[]
}) {
  const query = useDashboardQuery(mineQuery)
  const [last] = useState(() => recentWorkspace(userId))
  if (!query.data?.enabled) return <>
    <QueryFeedback query={query} />
    {!!managed.length && <div><ProjectAction action="service" projects={managed} /></div>}
  </>

  const inventories = query.data.projects
  const available = eligible.filter(p => inventories[p.id]?.images.length)
  const partial = eligible.some(p => inventories[p.id] === null)
  const rank = (w: Workspace) => w.state === "Running" ? 0 : w.state === "Starting" ? 1 : 2
  const all = eligible.flatMap(({ id }) =>
    (inventories[id]?.items ?? []).map(item => ({ id, item })))
  const recent = all.find(({ id, item }) => id + "/" + item.id === last)
  const selected = recent ?? all.sort((a, b) => rank(a.item) - rank(b.item))[0]
  const actions = !!managed.length || (!!selected && !!available.length)
  return <section className="grid min-w-0 gap-3" aria-label="Personal workspaces">
    <QueryFeedback query={query} />
    {partial && <p role="status" className="text-sm">
      Some projects could not be loaded. <Link to="/workspaces" className="underline">Check workspace access</Link>
    </p>}
    <div className={actions ? "grid gap-3 @3xl/main:grid-cols-[minmax(0,2fr)_minmax(16rem,1fr)]" : "grid min-w-0"}>
      {selected ? <Workspaces key={selected.id + "/" + selected.item.id} project={selected.id} compact
        featured={recent ? "Recent workspace" : "My workspace"}
        inventory={{ images: [], items: [selected.item] }} refresh={() => void query.refetch()} />
        : <Card className="items-start gap-3 p-5">
          <h2>{available.length ? "Create your first workspace" : "Workspace access"}</h2>
          <p className="text-sm text-muted-foreground">{available.length
            ? "Choose a development image and resources. Your private files stay available when you stop the workspace."
            : partial ? "Check your workspace access and try again."
              : "No development images are available. Ask your administrator to enable one for your project."}</p>
          <ProjectAction action="workspace" projects={available} />
        </Card>}
      {actions && <Card className="justify-center gap-3 p-5">
        <h2>Quick actions</h2>
        <div className="flex flex-wrap gap-2 [&>*]:grow">
          {selected && <ProjectAction action="workspace" projects={available} secondary />}
          <ProjectAction action="service" projects={managed} secondary />
        </div>
      </Card>}
    </div>
  </section>
}
