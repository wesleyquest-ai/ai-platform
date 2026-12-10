import type { CSSProperties } from "react"
import { Outlet } from "react-router"
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar"
import { AppSidebar } from "./app-sidebar"
import { SiteHeader } from "./site-header"

// The dashboard-01 shell hosts Vite routes through a React Router outlet.
export function AppLayout() {
  return (
    <SidebarProvider style={{ "--sidebar-width": "14rem", "--header-height": "3.25rem" } as CSSProperties}>
      <a className="sr-only z-50 focus:not-sr-only focus:absolute focus:bg-card focus:p-3" href="#main-content">Skip to content</a>
      <AppSidebar />
      <SidebarInset className="min-w-0">
        <SiteHeader />
        <div className="flex flex-1 flex-col">
          <section id="main-content" className="@container/main mx-auto flex w-full max-w-[86rem] flex-1 flex-col gap-4 p-4 sm:gap-5 sm:px-6 sm:py-6 xl:px-8" tabIndex={-1}>
            <Outlet />
          </section>
        </div>
      </SidebarInset>
    </SidebarProvider>
  )
}
