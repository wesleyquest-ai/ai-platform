import { QuickSearch } from "./quick-search"
import { ProjectSwitcher } from "@/features/projects/project-switcher"
import { useMutation } from "@tanstack/react-query"
import { CircleUserRound, Moon, Sun } from "lucide-react"
import { useState } from "react"
import { Link, useLocation, useMatch } from "react-router"
import { navigation } from "@/config/navigation"
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Separator } from "@/components/ui/separator"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { signOut, type PortalUser } from "@/features/auth/api"

export function SiteHeader({ user }: { user: PortalUser | null }) {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"))
  const logout = useMutation({ mutationFn: signOut })
  const { pathname } = useLocation()
  const projectId = useMatch("/projects/:projectId/*")?.params.projectId
  const child = pathname.split("/")[projectId ? 3 : 2]
  const section = navigation.find(item => item.href === pathname || (item.href !== "/" && pathname.startsWith(`${item.href}/`)))

  function toggleTheme() {
    document.documentElement.classList.toggle("dark", !dark)
    localStorage.setItem("portal-theme", dark ? "light" : "dark")
    setDark(!dark)
  }

  return (
    <header className="sticky top-0 z-20 flex h-(--header-height) shrink-0 items-center gap-2 border-b bg-card px-4 md:px-7 xl:px-9">
      <SidebarTrigger className="size-8 text-muted-foreground" />
      <Separator orientation="vertical" className="mr-1 data-[orientation=vertical]:h-4" />
      <Breadcrumb className="min-w-0 flex-1">
        <BreadcrumbList className="flex-nowrap">
          <BreadcrumbItem className="hidden sm:inline-flex"><BreadcrumbLink asChild><Link to="/">Platform</Link></BreadcrumbLink></BreadcrumbItem>
          <BreadcrumbSeparator className="hidden sm:block" />
          {child && section ? <>
            <BreadcrumbItem className={projectId ? "hidden sm:inline-flex" : undefined}><BreadcrumbLink asChild><Link to={section.href}>{section.label}</Link></BreadcrumbLink></BreadcrumbItem>
            {projectId && <>
              <BreadcrumbSeparator className="hidden sm:block" />
              <BreadcrumbItem className="min-w-0"><ProjectSwitcher id={projectId} section={child}/></BreadcrumbItem>
            </>}
            <BreadcrumbSeparator className="hidden sm:block" /><BreadcrumbItem className="hidden sm:inline-flex"><BreadcrumbPage className="capitalize">{child}</BreadcrumbPage></BreadcrumbItem>
          </> : projectId ? <>
            <BreadcrumbItem className="hidden sm:inline-flex"><BreadcrumbLink asChild><Link to="/projects">Projects</Link></BreadcrumbLink></BreadcrumbItem>
            <BreadcrumbSeparator className="hidden sm:block" />
            <BreadcrumbItem className="min-w-0">{projectId === "new" ? <BreadcrumbPage>New project</BreadcrumbPage> : <ProjectSwitcher id={projectId}/>}</BreadcrumbItem>
          </> : <BreadcrumbItem><BreadcrumbPage>{section?.label ?? "Page not found"}</BreadcrumbPage></BreadcrumbItem>}
        </BreadcrumbList>
      </Breadcrumb>
      <QuickSearch user={user}/>
      <Button variant="ghost" size="icon" className="size-8 text-muted-foreground" onClick={toggleTheme} aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}>
        {dark ? <Sun /> : <Moon />}
      </Button>
      {logout.isError && <span role="alert" className="text-xs text-destructive">Sign-out failed</span>}
      {user && <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="size-8" aria-label="Account"><CircleUserRound /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuLabel>{user.name}</DropdownMenuLabel>
          <DropdownMenuLabel className="text-xs text-muted-foreground">{user.admin ? "Platform administrator" : "Member"}</DropdownMenuLabel>
          <DropdownMenuLabel className="text-xs text-muted-foreground">Assigned projects · {user.projects.length}</DropdownMenuLabel>
          {user.projects.map(id => <DropdownMenuItem key={id} asChild>
            <Link to={`/projects/${encodeURIComponent(id)}`}>{id}</Link>
          </DropdownMenuItem>)}
          <DropdownMenuItem disabled={logout.isPending} onSelect={() => logout.mutate()}>Sign out</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>}
    </header>
  )
}
