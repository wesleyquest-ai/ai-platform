import { readPreference, savePreference } from "@/lib/storage"
import { QuickSearch } from "./quick-search"
import { ProjectSwitcher } from "@/features/projects/project-switcher"
import { useMutation } from "@tanstack/react-query"
import { Moon, Sun } from "lucide-react"
import { NotificationCenter } from "./notification-center"
import type { Operation } from "@/components/operations/api"
import { useState, useEffect } from "react"
import { Link, useLocation, useMatch } from "react-router"
import { navigation } from "@/config/navigation"
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Separator } from "@/components/ui/separator"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { signOut, type PortalUser } from "@/features/auth/api"

export function SiteHeader({ user, recent,activityError }: { activityError:boolean;recent?: Operation[]; user: PortalUser | null }) {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"))
  const logout = useMutation({ mutationFn: signOut })
  const { pathname } = useLocation()
  const projectId = useMatch("/projects/:projectId/*")?.params.projectId
  const child = pathname.split("/")[projectId ? 3 : 2]
  const section = navigation.find(
    (item) => item.href === pathname || (item.href !== "/" && pathname.startsWith(`${item.href}/`)),
  )

  const [theme, setTheme] = useState(() => readPreference("portal-theme") || "system")
  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)")
    function sync() {
      const enabled = theme === "system" ? media.matches : theme === "dark"
      document.documentElement.classList.toggle("dark", enabled)
      setDark(enabled)
    }
    sync()
    media.addEventListener("change", sync)
    return () => media.removeEventListener("change", sync)
  }, [theme])
  function choose(value: string) {
    savePreference("portal-theme", value === "system" ? null : value)
    setTheme(value)
  }
  const revision = import.meta.env.VITE_COMMIT_SHA
  return (
    <header className="sticky top-0 z-20 flex h-(--header-height) shrink-0 items-center gap-2 border-b bg-card px-4 md:px-7 xl:px-9">
      <SidebarTrigger className="size-8 text-muted-foreground" />
      <Separator orientation="vertical" className="mr-1 data-[orientation=vertical]:h-4" />
      <Breadcrumb className="min-w-0 flex-1">
        <BreadcrumbList className="w-full flex-nowrap">
          {child && section ? (
            <>
              <BreadcrumbItem className={projectId ? "hidden lg:inline-flex" : undefined}>
                <BreadcrumbLink asChild>
                  <Link to={section.href}>{section.label}</Link>
                </BreadcrumbLink>
              </BreadcrumbItem>
              {projectId && (
                <>
                  <BreadcrumbSeparator className="hidden lg:block" />
                  <BreadcrumbItem className="min-w-0 max-w-56 overflow-hidden">
                    <ProjectSwitcher id={projectId} section={child} />
                  </BreadcrumbItem>
                </>
              )}
              <BreadcrumbSeparator className="hidden sm:block" />
              <BreadcrumbItem className="hidden sm:inline-flex">
                <BreadcrumbPage className="capitalize">{child === "services" && section.href === "/infrastructure" ? "Platform services" : child}</BreadcrumbPage>
              </BreadcrumbItem>
            </>
          ) : projectId ? (
            <>
              <BreadcrumbItem className="hidden sm:inline-flex">
                <BreadcrumbLink asChild>
                  <Link to="/projects">Projects</Link>
                </BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator className="hidden sm:block" />
              <BreadcrumbItem className="min-w-0 max-w-56 overflow-hidden">
                {projectId === "new" ? (
                  <BreadcrumbPage>New project</BreadcrumbPage>
                ) : (
                  <ProjectSwitcher id={projectId} />
                )}
              </BreadcrumbItem>
            </>
          ) : (
            <BreadcrumbItem>
              <BreadcrumbPage>{section?.label ?? "Page not found"}</BreadcrumbPage>
            </BreadcrumbItem>
          )}
        </BreadcrumbList>
      </Breadcrumb>
      <QuickSearch user={user} />
      <Button
        variant="ghost"
        size="icon"
        className={user ? "hidden size-8 text-muted-foreground sm:inline-flex" : "size-8 text-muted-foreground"}
        onClick={() => choose(dark ? "light" : "dark")}
        aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
      >
        {dark ? <Sun /> : <Moon />}
      </Button>
      {user && <NotificationCenter error={activityError} recent={recent} />}
      {logout.isError && (
        <span role="alert" className="text-xs text-destructive">
          Sign-out failed
        </span>
      )}
      {user && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="size-8" aria-label="Account">
              <span className="grid size-7 place-items-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
                {user.name.slice(0, 2).toUpperCase()}
              </span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60 max-h-[80vh] overflow-y-auto break-words">
            <DropdownMenuLabel>{user.name}</DropdownMenuLabel>
            <DropdownMenuLabel className="text-xs text-muted-foreground">
              {user.admin ? "Platform administrator" : "Member"}
            </DropdownMenuLabel>
            <DropdownMenuLabel className="text-xs text-muted-foreground">
              Assigned projects · {user.projects.length}
            </DropdownMenuLabel>
            <DropdownMenuLabel className="mt-1 border-t text-xs">Appearance</DropdownMenuLabel>
            {["light", "dark", "system"].map((mode) => (
              <DropdownMenuItem key={mode} className="capitalize" onSelect={() => choose(mode)}>
                {mode}
                {theme === mode && <span className="ml-auto">✓</span>}
              </DropdownMenuItem>
            ))}
            <DropdownMenuLabel className="border-t text-xs">Keyboard shortcuts</DropdownMenuLabel>
            <div className="grid grid-cols-[1fr_auto] gap-1 px-2 pb-2 text-xs text-muted-foreground">
              Search<kbd>Ctrl / ⌘ K</kbd>Toggle sidebar<kbd>Ctrl / ⌘ B</kbd>
            </div>
            <DropdownMenuLabel className="border-t text-xs">About AI Platform</DropdownMenuLabel>
            <div className="px-2 pb-2 text-xs text-muted-foreground">
              Frontend {revision ? <code title={revision}>{revision.slice(0, 7)}</code> : "development build"}
            </div>
            <DropdownMenuItem disabled={logout.isPending} onSelect={() => logout.mutate()}>
              Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </header>
  )
}
