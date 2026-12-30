import { ErrorState } from "@/components/common/feedback"
import { lazy } from "react"
import { Link, Navigate, useLocation, createBrowserRouter } from "react-router"
import { PageHeading } from "@/components/common/page-heading"
import { AppLayout } from "@/components/layout/app-layout"
import { useQuery } from "@tanstack/react-query"
import { sessionQuery } from "@/features/auth/api"

const Deployments = lazy(async () => ({ default: (await import("@/features/deployments/deployments")).Deployments }))
const PipelineDirectory=lazy(()=>import("@/features/pipelines/pipeline-directory"))
const Activity = lazy(async () => ({ default: (await import("@/features/activity/activity")).Activity }))
const Registries = lazy(async () => ({ default: (await import("@/features/registries/registries")).Registries }))
const Infrastructure = lazy(async () => ({ default: (await import("@/features/infrastructure/infrastructure")).Infrastructure }))
const Overview = lazy(async () => ({ default: (await import("@/features/overview/overview")).Overview }))
const CreateProject = lazy(async () => ({ default: (await import("@/features/projects/project-manager")).CreateProject }))
const ProjectDetail = lazy(async () => ({ default: (await import("@/features/projects/project-detail")).ProjectDetail }))
const Projects = lazy(async () => ({ default: (await import("@/features/projects/projects")).Projects }))
const Workspaces = lazy(async () => ({ default: (await import("@/features/workspaces/workspaces")).Workspaces }))

const Directory = lazy(async () => ({ default: (await import("@/features/management/directory")).Directory }))

const Audit = lazy(async () => ({ default: (await import("@/features/management/audit")).Audit }))

function LegacyApplications() {
  const session = useQuery(sessionQuery)
  if (session.isPending) return null
  return session.data?.user?.admin ? <LegacyIntegrations /> : <Navigate replace to="/pipelines" />
}

function LegacyIntegrations() {
  const {search, hash} = useLocation()
  return <Navigate replace to={{pathname:"/infrastructure/connections", search, hash}} />
}

function PlatformPage({ children }: { children: React.ReactNode }) {
  const session = useQuery(sessionQuery)
  return session.data?.user?.admin ? children : <Navigate replace to="/" />
}

export const router = createBrowserRouter([{
  element: <AppLayout />,
  errorElement: <main className="mx-auto max-w-lg p-6">
    <ErrorState error={new Error("The page could not open. Reload to get the latest version.")}
      retry={() => window.location.reload()} />
  </main>,
  children: [
    { index: true, element: <Overview /> },
    { path: "deployments", element: <Deployments /> },
    {path:"applications",element:<LegacyApplications/>},
    {path:"integrations",element:<PlatformPage><LegacyIntegrations/></PlatformPage>},
    {path:"pipelines",element:<PipelineDirectory/>},
    { path: "activity", element: <Activity /> },
    { path: "projects", children: [
      { index: true, element: <Projects /> },
      { path: "new", element: <CreateProject /> },
      ...["workspaces","pipelines","deployments","resources","activity"].map(section => ({path: ":projectId/"+section, element: <ProjectDetail />})),
      { path: ":projectId/integrations",element:<ProjectDetail/>},
      {path:":projectId/settings", element: <ProjectDetail /> },
      { path: ":projectId", element: <ProjectDetail /> },
      { path: ":projectId/development", element: <ProjectDetail /> },
      ...["workloads","deployments","resources"].map(section => ({path: ":projectId/development/"+section, element: <ProjectDetail />})),
      { path: ":projectId/workloads", element: <ProjectDetail /> },
      { path: ":projectId/storage", element: <ProjectDetail /> },
      { path: ":projectId/production", element: <ProjectDetail /> },
      { path: ":projectId/members", element: <ProjectDetail /> },
    ] },
    { path: "workspaces", element: <Workspaces /> },
    { path: "registries", element: <PlatformPage><Registries /></PlatformPage> },
    { path: "infrastructure", element: <PlatformPage><Infrastructure /></PlatformPage> },
    { path: "infrastructure/connections", element: <PlatformPage><Infrastructure /></PlatformPage> },
    { path: "infrastructure/nodes", element: <PlatformPage><Infrastructure /></PlatformPage> },
    { path: "infrastructure/services", element: <PlatformPage><Infrastructure /></PlatformPage> },
    { path: "infrastructure/namespaces", element: <PlatformPage><Infrastructure /></PlatformPage> },
    { path: "infrastructure/allocation", element: <PlatformPage><Navigate replace to="/infrastructure" /></PlatformPage> },

    { path: "reports", element: <PlatformPage><Navigate replace to="/activity?section=statistics" /></PlatformPage> },
    { path: "directory", element: <PlatformPage><Directory /></PlatformPage> },
    { path: "audit", element: <PlatformPage><Audit /></PlatformPage> },
    { path: "*", element: <PageHeading title="Page not found" description="This page could not be found."
      demo={false} action={<Link to="/" className="font-medium text-primary hover:underline">Back to overview</Link>} /> },
  ],
}])
