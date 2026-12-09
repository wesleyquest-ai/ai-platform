import { Bell, Moon, Search, Sun } from "lucide-react"
import { useState } from "react"
import { Link, useLocation, useMatch } from "react-router"
import { navigation } from "@/config/navigation"
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Separator } from "@/components/ui/separator"
import { SidebarTrigger } from "@/components/ui/sidebar"

export function SiteHeader() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"))
  const { pathname } = useLocation()
  const projectId = useMatch("/projects/:projectId")?.params.projectId
  const section = navigation.flatMap(group => group.items)
    .find(item => item.href === pathname || (item.href !== "/" && pathname.startsWith(`${item.href}/`)))

  function toggleTheme() {
    document.documentElement.classList.toggle("dark", !dark)
    localStorage.setItem("portal-theme", dark ? "light" : "dark")
    setDark(!dark)
  }

  return (
    <header className="sticky top-0 z-20 flex h-(--header-height) shrink-0 items-center gap-3 border-b bg-card px-4 md:px-6">
      <SidebarTrigger />
      <Separator orientation="vertical" className="data-[orientation=vertical]:h-5" />
      <Breadcrumb className="min-w-0 flex-1">
        <BreadcrumbList className="flex-nowrap">
          {projectId ? <>
            <BreadcrumbItem><BreadcrumbLink asChild><Link to="/projects">Projects</Link></BreadcrumbLink></BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem className="min-w-0"><BreadcrumbPage className="truncate">{projectId}</BreadcrumbPage></BreadcrumbItem>
          </> : <BreadcrumbItem><BreadcrumbPage>{section?.label ?? "Page not found"}</BreadcrumbPage></BreadcrumbItem>}
        </BreadcrumbList>
      </Breadcrumb>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" aria-label="Search preview"><Search /><span className="hidden sm:inline">Search</span></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end"><DropdownMenuLabel>Search is a placeholder in this demo.</DropdownMenuLabel></DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label="Notifications preview"><Bell /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end"><DropdownMenuLabel>Notifications are a placeholder in this demo.</DropdownMenuLabel></DropdownMenuContent>
      </DropdownMenu>
      <Button variant="ghost" size="icon" onClick={toggleTheme} aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}>
        {dark ? <Sun /> : <Moon />}
      </Button>
    </header>
  )
}
