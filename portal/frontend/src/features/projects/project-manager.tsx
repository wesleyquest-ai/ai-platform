import { ProjectRegistry } from "../registries/project-registry"
import { ProjectForm } from "./project-form"
import { Connections } from "../applications/connections"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { useQuery } from "@tanstack/react-query"
import { LoadingState, QueryFeedback } from "@/components/common/feedback"
import { Button } from "@/components/ui/button"
import { Card, CardDescription, CardTitle } from "@/components/ui/card"
import { optionsQuery } from "./management-api"

import { Link, Navigate, useNavigate, useSearchParams } from "react-router"
import { sessionQuery } from "../auth/api"

const titles = {
  production: "Production resources",
  create: "New project",
  edit: "Edit project",
  resources: "Manage resources",
  delete: "Permanently delete project",
}
export type Editor = { mode: keyof typeof titles; id: string }
function ProjectManager({ close, editor }: { editor: Editor; close: () => void }) {
  const query = useDashboardQuery({ ...optionsQuery, refetchOnMount: "always" })
  return (
    <Card className="p-5 shadow-none">
      <div>
        <CardTitle>
          {titles[editor.mode]} {editor.id && "· " + editor.id}
        </CardTitle>
        <CardDescription>
          Changes are committed directly to GitOps main. Argo CD applies them asynchronously.
        </CardDescription>
      </div>
      <QueryFeedback query={query} />
      {query.data && <ProjectForm options={query.data} editor={editor} close={close} />}
      {query.isError && !query.data && <Button onClick={close}>Close</Button>}
    </Card>
  )
}

export function CreateProject() {
  const session = useQuery(sessionQuery)
  const navigate = useNavigate()
  if (session.isPending) return <LoadingState />
  if (!session.data?.user?.admin) return <Navigate replace to="/projects" />
  return (
    <div className="mx-auto w-full max-w-4xl">
      <Link to="/projects" className="mb-4 inline-block text-sm text-muted-foreground hover:underline">
        Back to projects
      </Link>
      <ProjectManager editor={{ mode: "create", id: "" }} close={() => navigate("/projects")} />
    </div>
  )
}

export function ProjectSettings({ id, admin }: { id: string; admin: boolean }) {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const section = params.get("section")
  if (!admin)
    return (
      <>
        <h3 className="font-medium">Connections</h3>
        <Connections key={id} project={id} />
      </>
    )
  const mode =
    section === "registry" ||
    section === "connections" ||
    section === "production" ||
    section === "resources" ||
    section === "delete"
      ? section
      : "edit"
  return (
    <div className="grid items-start gap-4 @3xl/main:grid-cols-[12rem_minmax(0,1fr)]">
      <nav
        aria-label="Project settings"
        className="grid grid-cols-2 gap-1 @lg/main:grid-cols-3 @3xl/main:grid-cols-1"
      >
        {(["edit", "resources", "production", "registry", "connections", "delete"] as const).map((key) => (
          <Button
            key={key}
            variant={mode === key ? "secondary" : "ghost"}
            className="justify-start"
            aria-current={mode === key ? "page" : undefined}
            onClick={() => setParams({ section: key })}
          >
            {
              {
                edit: "General",
                resources: "Development",
                production: "Production",
                registry: "Registry",
                connections: "Connections",
                delete: "Danger zone",
              }[key]
            }
          </Button>
        ))}
      </nav>
      {mode === "registry" ? (
        <ProjectRegistry key={id} project={id} />
      ) : mode === "connections" ? (
        <Connections key={id} project={id} />
      ) : (
        <ProjectManager key={id + mode} editor={{ id, mode }} close={() => navigate("/projects")} />
      )}
    </div>
  )
}
