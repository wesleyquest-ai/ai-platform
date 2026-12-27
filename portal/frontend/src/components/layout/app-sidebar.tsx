import {activityKey} from "@/components/operations/api"
import { Notifications } from "@/components/operations/notifications"
import type { Operation } from "@/components/operations/api"
import { useDashboardQuery, dashboardRefreshMs, runningRefreshMs } from "@/lib/dashboard-query"
import { apiQuery } from "@/lib/api"
import { useQuery } from "@tanstack/react-query"
import { sessionQuery } from "@/features/auth/api"
import { Layers3 } from "lucide-react"
import { NavLink } from "react-router"
import { visibleNavigation } from "@/config/navigation"
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent,
  SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarRail, useSidebar,
} from "@/components/ui/sidebar"

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

const revision = import.meta.env.VITE_COMMIT_SHA ?? ""

// The collapsible navigation follows sidebar-07.
export function AppSidebar() {
  const user = useQuery(sessionQuery).data?.user
  const activity = useDashboardQuery({
    ...apiQuery<{running:number;recent?:Operation[]}>("/activity/running?watch=true",[...activityKey,"running",user?.id]),
    enabled:!!user,
    refetchInterval: query => query.state.data?.running ? runningRefreshMs : dashboardRefreshMs,
  }).data
  const running=activity?.running
  const { isMobile, setOpenMobile } = useSidebar()
  function closeMobileMenu() {
    if (isMobile) setOpenMobile(false)
  }

  return (
    <Sidebar collapsible="icon">
      {user && <Notifications key={user.id} recent={activity?.recent}/>}
      <SidebarHeader className="px-3 py-2 group-data-[collapsible=icon]:px-2">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild tooltip="AI Platform" className="h-10">
              <NavLink to="/" onClick={closeMobileMenu} aria-label="AI Platform home">
                <span className="flex aspect-square size-8 shrink-0 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground">
                  <Layers3 className="size-[17px]" aria-hidden="true" />
                </span>
                <span className="truncate text-[15px] font-semibold tracking-tight">AI Platform</span>
              </NavLink>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent className="px-1.5 py-3 group-data-[collapsible=icon]:px-0">
        <SidebarGroup>
          <SidebarGroupContent>
            <nav aria-label="Primary navigation">
              <SidebarMenu className="gap-1">
                {visibleNavigation(user).map(({ label, href, icon: Icon, group }) => (
                  <SidebarMenuItem key={href} className={href==="/infrastructure"?"mt-3 border-t border-sidebar-border pt-3":undefined}>
                    {group && <div className="px-2 pt-3 pb-1 text-xs font-medium uppercase tracking-wider text-sidebar-foreground/70 group-data-[collapsible=icon]:hidden">{group}</div>}
                    <SidebarMenuButton asChild tooltip={label}
                      className="h-9 gap-2.5 text-sidebar-foreground aria-[current=page]:bg-sidebar-accent aria-[current=page]:font-semibold aria-[current=page]:text-sidebar-accent-foreground">
                      <NavLink to={href} end={href === "/"} onClick={closeMobileMenu}>
                        <Icon aria-hidden="true" />
                        <span>{label}</span>
                        {href==="/activity" && !!running && <span className="ml-auto rounded-full bg-primary px-2 text-xs text-primary-foreground" aria-label={running+" running operations"}>{running}</span>}
                      </NavLink>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </nav>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      {/^[0-9a-f]{40}$/.test(revision) && (
        <SidebarFooter className="px-4 pb-4 group-data-[collapsible=icon]:hidden">
          <Tooltip>
            <TooltipTrigger asChild>
              <code tabIndex={0} className="focus-ring w-fit cursor-help rounded text-xs text-muted-foreground">
                <span className="sr-only">Frontend commit </span>{revision.slice(0, 7)}
              </code>
            </TooltipTrigger>
            <TooltipContent side="top" align="start" className="max-w-[90vw] break-all">
              Frontend commit <code>{revision}</code>
            </TooltipContent>
          </Tooltip>
        </SidebarFooter>
      )}
      <SidebarRail />
    </Sidebar>
  )
}
