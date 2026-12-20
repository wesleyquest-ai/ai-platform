import { Deployments } from "@/features/projects/deployments"
import { Activity } from "@/features/activity/activity"
import { Link, createBrowserRouter } from "react-router"
import { PageHeading } from "@/components/common/page-heading"
import { AppLayout } from "@/components/layout/app-layout"
import { Card, CardContent } from "@/components/ui/card"
import { navigation } from "@/config/navigation"
import { Infrastructure } from "@/features/infrastructure/infrastructure"
import { Overview } from "@/features/overview/overview"
import { CreateProject } from "@/features/projects/project-manager"
import { ProjectDetail } from "@/features/projects/project-detail"
import { Projects } from "@/features/projects/projects"
import { Workspaces } from "@/features/workspaces/workspaces"

const plannedRoutes = navigation.filter(item => item.planned).map(item => ({
  path: item.href.slice(1),
  element: <>
    <PageHeading title={item.label} description="Coming soon" demo={false} />
    <Card className="shadow-none"><CardContent>
      <item.icon className="mb-3 size-6 text-primary" aria-hidden="true" />
      <p className="text-muted-foreground">This section is planned for a future release.</p>
    </CardContent></Card>
  </>,
}))

export const router = createBrowserRouter([{
  element: <AppLayout />,
  children: [
    { index: true, element: <Overview /> },
    { path: "deployments", element: <Deployments /> },
    { path: "activity", element: <Activity /> },
    { path: "projects", children: [
      { index: true, element: <Projects /> },
      { path: "new", element: <CreateProject /> },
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
    { path: "infrastructure", element: <Infrastructure /> },
    { path: "infrastructure/nodes", element: <Infrastructure /> },
    { path: "infrastructure/services", element: <Infrastructure /> },
    { path: "infrastructure/namespaces", element: <Infrastructure /> },
    { path: "infrastructure/allocation", element: <Infrastructure /> },
    ...plannedRoutes,
    { path: "*", element: <PageHeading title="Page not found" description="This page could not be found."
      demo={false} action={<Link to="/" className="font-medium text-primary hover:underline">Back to overview</Link>} /> },
  ],
}])
