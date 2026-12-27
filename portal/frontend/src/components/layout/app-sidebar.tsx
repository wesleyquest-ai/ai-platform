import {useListLinks} from "@/hooks/use-list-links"
import { useQuery } from "@tanstack/react-query"
import { sessionQuery } from "@/features/auth/api"
import { Layers3 } from "lucide-react"
import { NavLink } from "react-router"
import { visibleNavigation } from "@/config/navigation"
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar"

export function AppSidebar({ running }: { running?: number }) {
  const user = useQuery(sessionQuery).data?.user
  const listLink=useListLinks(user?.id)
  const { isMobile, setOpenMobile } = useSidebar()
  function closeMobileMenu() {
    if (isMobile) setOpenMobile(false)
  }

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader className="px-3 py-2 group-data-[collapsible=icon]:px-2">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              size="lg"
              asChild
              tooltip="AI Platform"
              className="h-10 group-data-[collapsible=icon]:size-10! group-data-[collapsible=icon]:justify-center"
            >
              <NavLink to="/" onClick={closeMobileMenu} aria-label="AI Platform home">
                <span className="flex aspect-square size-8 shrink-0 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground">
                  <Layers3 className="size-[17px]" aria-hidden="true" />
                </span>
                <span className="group-data-[collapsible=icon]:hidden truncate text-[15px] font-semibold tracking-tight">AI Platform</span>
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
                  <SidebarMenuItem
                    key={href}
                    className={href === "/infrastructure" ? "mt-3 border-t border-sidebar-border pt-3" : undefined}
                  >
                    {group && (
                      <div className="px-2 pt-3 pb-1 text-xs font-medium uppercase tracking-wider text-sidebar-foreground/70 group-data-[collapsible=icon]:hidden">
                        {group}
                      </div>
                    )}
                    <SidebarMenuButton
                      asChild
                      tooltip={label}
                      className="relative group-data-[collapsible=icon]:size-10! group-data-[collapsible=icon]:justify-center [&>svg]:size-[18px] h-9 gap-2.5 text-sidebar-foreground aria-[current=page]:bg-sidebar-accent aria-[current=page]:font-semibold aria-[current=page]:text-sidebar-accent-foreground"
                    >
                      <NavLink to={listLink(href)} end={href === "/"} onClick={closeMobileMenu}>
                        <Icon aria-hidden="true" />
                        <span className="group-data-[collapsible=icon]:sr-only">{label}</span>
                        {href === "/activity" && !!running && (
                          <span
                            className="group-data-[collapsible=icon]:absolute group-data-[collapsible=icon]:right-1 group-data-[collapsible=icon]:top-1 group-data-[collapsible=icon]:size-2 group-data-[collapsible=icon]:p-0 group-data-[collapsible=icon]:text-[0px] ml-auto rounded-full bg-primary px-2 text-xs text-primary-foreground"
                            aria-label={running + " running operations"}
                          >
                            {running}
                          </span>
                        )}
                      </NavLink>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </nav>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarRail />
    </Sidebar>
  )
}
