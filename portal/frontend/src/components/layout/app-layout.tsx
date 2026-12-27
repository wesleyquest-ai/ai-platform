import { useQuery } from "@tanstack/react-query"
import { isTemporaryFailure } from "@/lib/api"
import { AutoRefresh } from "@/lib/dashboard-query"
import { Suspense, useState, type CSSProperties } from "react"
import { Navigate, Outlet, useLocation } from "react-router"
import { ErrorState, LoadingState, RefreshWarning } from "@/components/common/feedback"
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar"
import { sessionQuery } from "@/features/auth/api"
import { SignIn } from "@/features/auth/sign-in"
import { useSessionActivity } from "@/features/auth/use-session-activity"
import { AppSidebar } from "./app-sidebar"
import { SiteHeader } from "./site-header"

// The dashboard-01 shell hosts Vite routes through a React Router outlet.
export function AppLayout() {
  const {pathname,search} = useLocation()
  const autoRefresh = useState(true)
  const session = useQuery({
    ...sessionQuery,
    refetchOnWindowFocus: "always",
    refetchInterval: query => query.state.data?.status === "authenticated" ? 30_000 : false,
  })
  useSessionActivity(session.data?.status === "authenticated")
  if (session.isPending) return <main className="mx-auto max-w-sm p-4"><LoadingState /></main>
  if (session.isError && (!session.data || !isTemporaryFailure(session.error))) return <main className="mx-auto max-w-md p-4">
    <ErrorState error={session.error} retry={() => void session.refetch()} />
  </main>
  if (!session.data || session.data.status === "signed_out") return <SignIn />

  const legacyId = new URLSearchParams(search).get("operation")
  if (legacyId && (pathname==="/projects" || pathname.endsWith("/deployments")))
    return <Navigate replace to={"/activity?"+new URLSearchParams({operation:legacyId})}/>

  return (
    <AutoRefresh value={autoRefresh}>
      <SidebarProvider style={{ "--sidebar-width": "14rem", "--header-height": "3.25rem" } as CSSProperties}>
        <a className="sr-only z-50 focus:not-sr-only focus:absolute focus:bg-card focus:p-3" href="#main-content">Skip to content</a>
        <AppSidebar />
        <SidebarInset className="min-w-0">
          <SiteHeader user={session.data.user} />
          <div className="flex flex-1 flex-col">
            <section id="main-content" className="@container/main mx-auto flex w-full max-w-[86rem] flex-1 flex-col gap-4 p-4 sm:gap-6 sm:p-6 xl:px-10" tabIndex={-1}>
              {session.isRefetchError && <RefreshWarning
                message="Session check failed. Your access could not be verified."
                retry={() => void session.refetch()} />}
              <Suspense fallback={<LoadingState />}><Outlet /></Suspense>
            </section>
          </div>
        </SidebarInset>
      </SidebarProvider>
    </AutoRefresh>
  )
}
