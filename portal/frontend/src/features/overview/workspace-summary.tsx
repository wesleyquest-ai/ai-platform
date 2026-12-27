import { useState } from "react"
import { Link } from "react-router"
import { QueryFeedback } from "@/components/common/feedback"
import { ProjectAction } from "@/components/common/project-action"
import { Card } from "@/components/ui/card"
import type { UseQueryResult } from "@tanstack/react-query"
import { type Mine, type Workspace } from "../workspaces/api"
import { recentWorkspace } from "../workspaces/use-workspace-change"
import { Workspaces } from "../workspaces/workspace-list"

type Project = { id: string; name: string }

export function WorkspaceSummary({
  query,
  userId,
  eligible,
  managed,
}: {
  query: UseQueryResult<Mine>
  userId: string
  eligible: Project[]
  managed: Project[]
}) {
  const [last] = useState(() => recentWorkspace(userId))
  if (!query.data?.enabled)
    return (
      <>
        <QueryFeedback query={query} />
        {!!managed.length && (
          <div>
            <ProjectAction action="service" projects={managed} />
          </div>
        )}
      </>
    )

  const inventories = query.data.projects
  const available = eligible.filter((p) => inventories[p.id]?.images.length)
  const partial = eligible.some((p) => inventories[p.id] === null)
  const rank = (w: Workspace) => (w.state === "Running" ? 0 : w.state === "Starting" ? 1 : 2)
  const all = eligible.flatMap(({ id }) => (inventories[id]?.items ?? []).map((item) => ({ id, item })))
  const recent = all.find(({ id, item }) => id + "/" + item.id === last)
  const selected = recent ?? all.sort((a, b) => rank(a.item) - rank(b.item))[0]
  const actions = all.length > 1 || !!managed.length || (!!selected && !!available.length)
  return (
    <section className="grid min-w-0 gap-3" aria-label="Personal workspaces">
      <QueryFeedback query={query} />
      {partial && (
        <p role="status" className="text-sm">
          Some projects could not be loaded.{" "}
          <Link to="/workspaces" className="underline">
            Check workspace access
          </Link>
        </p>
      )}
      <div
        className={actions ? "grid gap-3 @3xl/main:grid-cols-[minmax(0,2fr)_minmax(16rem,1fr)]" : "grid min-w-0"}
      >
        {selected ? (
          <Workspaces
            key={selected.id + "/" + selected.item.id}
            project={selected.id}
            compact
            featured={recent ? "Recent workspace" : "My workspace"}
            inventory={{ images: [], items: [selected.item] }}
          />
        ) : (
          <Card className="items-start gap-3 p-5">
            <h2>{available.length ? "Create your first workspace" : "Workspace access"}</h2>
            <p className="text-sm text-muted-foreground">
              {available.length
                ? "Choose a development image and resources. Your private files stay available when you stop the workspace."
                : partial
                  ? "Check your workspace access and try again."
                  : "No development images are available. Ask your administrator to enable one for your project."}
            </p>
            <ProjectAction action="workspace" projects={available} />
          </Card>
        )}
        {actions && (
          <Card className="justify-center gap-3 p-5">
            <h2>Quick actions</h2>
            {all.filter(w=>w!==selected&&w.item.state==="Running").slice(0,2).map(({id,item})=>
              <Link key={id+item.id} className="focus-ring flex min-w-0 items-center justify-between gap-2 text-sm hover:underline"
                to={"/workspaces?"+new URLSearchParams({project:id,workspace:item.id})}>
                <span className="truncate">{item.name} · {id}</span><span className="text-xs text-muted-foreground">View →</span>
              </Link>)}
            {all.length > 0 && (
              <div className="flex flex-wrap gap-2 text-sm">
                {["Running", "Stopped", "Starting"].map((state) => {
                  const count = all.filter(({ item }) => item.state === state).length
                  return count ? (
                    <Link
                      key={state}
                      className="focus-ring rounded-md bg-muted px-3 py-2 hover:underline"
                      to={"/workspaces?state=" + state}
                    >
                      {state} · {count}
                    </Link>
                  ) : null
                })}
              </div>
            )}
            <div className="flex flex-wrap gap-2 [&>*]:grow">
              {selected && <ProjectAction action="workspace" projects={available} secondary />}
              <ProjectAction action="service" projects={managed} secondary />
            </div>
          </Card>
        )}
      </div>
    </section>
  )
}
