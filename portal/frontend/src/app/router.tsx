import { Deployments } from "@/features/projects/deployments"
import { Activity } from "@/features/activity/activity"
import { Link, createBrowserRouter } from "react-router"
import { PageHeading } from "@/components/common/page-heading"
import { AppLayout } from "@/components/layout/app-layout"
import { useQuery } from "@tanstack/react-query"
import { sessionQuery } from "@/features/auth/api"
import { Navigate } from "react-router"
import { Infrastructure } from "@/features/infrastructure/infrastructure"
import { Overview } from "@/features/overview/overview"
import { CreateProject } from "@/features/projects/project-manager"
import { ProjectDetail } from "@/features/projects/project-detail"
import { Projects } from "@/features/projects/projects"
import { Workspaces } from "@/features/workspaces/workspaces"

function PlatformPage({ children }: { children: React.ReactNode }) {
  const session = useQuery(sessionQuery)
  return session.data?.user?.admin ? children : <Navigate replace to="/" />
}

export const router = createBrowserRouter([{
  element: <AppLayout />,
  children: [
    { index: true, element: <Overview /> },
    { path: "deployments", element: <Deployments /> },
    { path: "activity", element: <PlatformPage><Activity /></PlatformPage> },
    { path: "projects", children: [
      { index: true, element: <Projects /> },
      { path: "new", element: <CreateProject /> },
      ...["workspaces","deployments","resources"].map(section => ({path: ":projectId/"+section, element: <ProjectDetail />})),
      { path: ":projectId/settings", element: <ProjectDetail /> },
      { path: ":projectId", element: <ProjectDetail /> },
      { path: ":projectId/development", element: <ProjectDetail /> },
      ...["workloads","deployments","resources"].map(section => ({path: ":projectId/development/"+section, element: <ProjectDetail />})),
      { path: ":projectId/workloads", element: <ProjectDetail /> },
      { path: ":projectId/storage", element: <ProjectDetail /> },
      { path: ":projectId/production", element: <ProjectDetail /> },
      { path: ":projectId/members", element: <ProjectDetail /> },
    ] },
    { path: "workspaces", element: <Workspaces /> },
    { path: "infrastructure", element: <PlatformPage><Infrastructure /></PlatformPage> },
    { path: "infrastructure/nodes", element: <PlatformPage><Infrastructure /></PlatformPage> },
    { path: "infrastructure/services", element: <PlatformPage><Infrastructure /></PlatformPage> },
    { path: "infrastructure/namespaces", element: <PlatformPage><Infrastructure /></PlatformPage> },
    { path: "infrastructure/allocation", element: <PlatformPage><Infrastructure /></PlatformPage> },

    { path: "*", element: <PageHeading title="Page not found" description="This page could not be found."
      demo={false} action={<Link to="/" className="font-medium text-primary hover:underline">Back to overview</Link>} /> },
  ],
}])
