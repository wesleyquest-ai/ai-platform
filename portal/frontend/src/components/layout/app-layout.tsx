import { activityKey, type Operation } from "@/components/operations/api"
import { Notifications } from "@/components/operations/notifications"
import { AutoRefresh, useDashboardQuery, dashboardRefreshMs, runningRefreshMs } from "@/lib/dashboard-query"

import { useQuery } from "@tanstack/react-query"
import { apiQuery, isTemporaryFailure } from "@/lib/api"

import { Suspense, useState, type CSSProperties } from "react"
import { Navigate, Outlet, useLocation } from "react-router"
import { ErrorState, LoadingState, RefreshWarning } from "@/components/common/feedback"
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar"
import { sessionQuery, type PortalUser } from "@/features/auth/api"
import { SignIn } from "@/features/auth/sign-in"
import { useSessionActivity } from "@/features/auth/use-session-activity"
import { AppSidebar } from "./app-sidebar"
import { SiteHeader } from "./site-header"

// The dashboard-01 shell hosts Vite routes through a React Router outlet.
export function AppLayout() {
  const { pathname, search } = useLocation()
  const autoRefresh = useState(true)
  const session = useQuery({
    ...sessionQuery,
    refetchOnWindowFocus: "always",
    refetchInterval: (query) => (query.state.data?.status === "authenticated" ? 30_000 : false),
  })
  useSessionActivity(session.data?.status === "authenticated")
  if (session.isPending)
    return (
      <main className="mx-auto max-w-sm p-4">
        <LoadingState />
      </main>
    )
  if (session.isError && (!session.data || !isTemporaryFailure(session.error)))
    return (
      <main className="mx-auto max-w-md p-4">
        <ErrorState error={session.error} retry={() => void session.refetch()} />
      </main>
    )
  if (!session.data || session.data.status === "signed_out") return <SignIn loggedOut={session.data?.logged_out} />

  const legacyId = new URLSearchParams(search).get("operation")
  if (legacyId && (pathname === "/projects" || pathname.endsWith("/deployments")))
    return <Navigate replace to={"/activity?" + new URLSearchParams({ operation: legacyId })} />

  return (
    <AutoRefresh value={autoRefresh}>
      <Shell user={session.data.user} warning={session.isRefetchError} retry={() => void session.refetch()} />
    </AutoRefresh>
  )
}

function Shell({ user, warning, retry }: { user: PortalUser | null; warning: boolean; retry: () => void }) {
  const {pathname}=useLocation()
  const activity = useDashboardQuery({
    ...apiQuery<{ running: number; recent?: Operation[] }>("/activity/running?watch=true", [
      ...activityKey,
      "running",
      user?.id,
    ]),
    enabled: !!user,
    refetchInterval: (query) => (query.state.data?.running ? runningRefreshMs : dashboardRefreshMs),
  })
  return (
    <SidebarProvider
      defaultOpen={!document.cookie.split("; ").includes("sidebar_state=false")}
      style={{ "--sidebar-width": "14rem", "--header-height": "3.25rem" } as CSSProperties}
    >
      <a className="sr-only z-50 focus:not-sr-only focus:absolute focus:bg-card focus:p-3" href="#main-content">
        Skip to content
      </a>
      {user && <Notifications key={user.id} recent={activity.data?.recent} />}
      <AppSidebar running={activity.data?.running} />
      <SidebarInset className="min-w-0">
        <SiteHeader activityError={activity.isError} user={user} recent={activity.data?.recent} />
        <div className="flex flex-1 flex-col">
          <section
            id="main-content"
            className="@container/main mx-auto flex w-full max-w-[86rem] flex-1 flex-col gap-4 p-4 sm:gap-6 sm:p-6 xl:px-10"
            tabIndex={-1}
          >
            {warning && (
              <RefreshWarning message="Session check failed. Your access could not be verified." retry={retry} />
            )}
            <Suspense fallback={<LoadingState list={["/projects","/pipelines","/deployments","/workspaces","/audit","/directory"].includes(pathname)}/>}>
              <Outlet />
            </Suspense>
          </section>
        </div>
      </SidebarInset>
    </SidebarProvider>
  )
}
