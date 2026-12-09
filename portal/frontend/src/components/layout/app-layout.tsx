import type { CSSProperties } from "react"
import { Outlet } from "react-router"
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar"
import { AppSidebar } from "./app-sidebar"
import { SiteHeader } from "./site-header"

// Shell adapted from the official shadcn/ui dashboard-01 page.
export function AppLayout() {
  return (
    <SidebarProvider style={{ "--sidebar-width": "15rem", "--header-height": "3.75rem" } as CSSProperties}>
      <a className="sr-only z-50 focus:not-sr-only focus:absolute focus:bg-card focus:p-3" href="#main-content">Skip to content</a>
      <AppSidebar />
      <SidebarInset className="min-w-0 bg-background">
        <SiteHeader />
        <section id="main-content" className="mx-auto w-full max-w-7xl space-y-6 p-4 sm:p-6 lg:p-8" tabIndex={-1}>
          <Outlet />
        </section>
      </SidebarInset>
    </SidebarProvider>
  )
}
