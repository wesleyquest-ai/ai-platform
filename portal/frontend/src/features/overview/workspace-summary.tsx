import { useState } from "react"
import { Link } from "react-router"
import { QueryFeedback } from "@/components/common/feedback"
import { ProjectAction } from "@/components/common/project-action"
import { Card } from "@/components/ui/card"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { mineQuery, workspaceIssue, type Workspace } from "../workspaces/api"
import { recentWorkspace } from "../workspaces/workspace-actions"
import { Workspaces } from "../workspaces/workspace-list"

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
  const issues = all.filter(({item}) => workspaceIssue(item)).length
  const recent = all.find(({ id, item }) => id + "/" + item.id === last)
  const selected = recent ?? all.sort((a, b) => rank(a.item) - rank(b.item))[0]
  const actions = !!managed.length || (!!selected && !!available.length)
  return <section className="grid min-w-0 gap-3" aria-label="Personal workspaces">
    <QueryFeedback query={query} />
    {!!issues && <Link className="focus-ring rounded-lg border border-destructive/30 bg-destructive-subtle px-4 py-3 text-sm font-medium text-destructive hover:underline" to="/workspaces?state=attention">
      {issues} {issues === 1 ? "workspace needs" : "workspaces need"} attention · Troubleshoot
    </Link>}
    {partial && <p role="status" className="text-sm">
      Some projects could not be loaded. <Link to="/workspaces" className="underline">Check workspace access</Link>
    </p>}
    <div className={actions ? "grid gap-3 @3xl/main:grid-cols-[minmax(0,2fr)_minmax(16rem,1fr)]" : "grid min-w-0"}>
      {selected ? <Workspaces key={selected.id + "/" + selected.item.id} project={selected.id} compact
        featured={recent ? "Recent workspace" : "My workspace"}
        inventory={{ images: [], items: [selected.item] }} />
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
        {all.length > 1 && <div className="flex flex-wrap gap-2 text-sm">
          {["Running","Stopped","Starting"].map(state => {
            const count = all.filter(({item}) => item.state === state).length
            return count ? <Link key={state} className="focus-ring rounded-md bg-muted px-3 py-2 hover:underline" to={"/workspaces?state="+state}>
              {state} · {count}
            </Link> : null
          })}
        </div>}
        <div className="flex flex-wrap gap-2 [&>*]:grow">
          {selected && <ProjectAction action="workspace" projects={available} secondary />}
          <ProjectAction action="service" projects={managed} secondary />
        </div>
      </Card>}
    </div>
  </section>
}
