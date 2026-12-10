import { Layers3 } from "lucide-react"
import { NavLink } from "react-router"
import { navigation } from "@/config/navigation"
import {
  Sidebar, SidebarContent, SidebarGroup, SidebarGroupContent, SidebarGroupLabel,
  SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarRail, useSidebar,
} from "@/components/ui/sidebar"

// The collapsible navigation follows sidebar-07.
export function AppSidebar() {
  const { isMobile, setOpenMobile } = useSidebar()
  function closeMobileMenu() {
    if (isMobile) setOpenMobile(false)
  }

  return (
    <Sidebar collapsible="icon" aria-label="Primary navigation">
      <SidebarHeader className="border-b border-sidebar-border px-3 py-2 group-data-[collapsible=icon]:px-2">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild tooltip="AI Platform" className="h-10">
              <NavLink to="/" onClick={closeMobileMenu} aria-label="AI Platform home">
                <span className="flex aspect-square size-8 shrink-0 items-center justify-center rounded-[9px] bg-sidebar-primary text-sidebar-primary-foreground">
                  <Layers3 className="size-[17px]" aria-hidden="true" />
                </span>
                <span className="truncate text-[15px] font-semibold tracking-tight">AI Platform</span>
              </NavLink>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent className="gap-4 px-2 py-3 group-data-[collapsible=icon]:px-0">
        {navigation.map(group => (
          <SidebarGroup key={group.label} className="py-0">
            <SidebarGroupLabel className="h-7 text-xs font-medium text-[var(--sidebar-muted)]">{group.label}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu className="gap-1">
                {group.items.map(({ label, href, icon: Icon, planned }) => (
                  <SidebarMenuItem key={href}>
                    <SidebarMenuButton asChild tooltip={label} data-planned={planned || undefined}
                      className="h-9 gap-2.5 text-sidebar-foreground data-[planned=true]:text-[var(--sidebar-muted)] aria-[current=page]:bg-sidebar-accent aria-[current=page]:font-semibold aria-[current=page]:text-sidebar-accent-foreground">
                      <NavLink to={href} end={href === "/"} onClick={closeMobileMenu}>
                        <Icon aria-hidden="true" />
                        <span>{label}</span>
                      </NavLink>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>
      <SidebarRail />
    </Sidebar>
  )
}
