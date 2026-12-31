import { usePins } from "@/hooks/use-preference"
import { useEffect, useState } from "react"
import { Link } from "react-router"
import { Dialog } from "radix-ui"
import { Search, Star, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { canManageServices, hasWorkspaceRole, visibleNavigation } from "@/config/navigation"
import type { PortalUser } from "@/features/auth/api"
import { projectOrder, usePreferences } from "@/features/projects/preferences"
import { projectsQuery } from "@/features/projects/api"
import { mineQuery } from "@/features/workspaces/api"
import { catalogQuery, launchLinks } from "@/features/applications/api"
import { pipelineDirectory, pipelineLink } from "@/features/pipelines/pipeline-api"
import { deploymentSummaryQuery } from "@/features/deployments/api"
import { useDashboardQuery } from "@/lib/dashboard-query"

type Destination = { label: string; href: string; context: string; favorite?: boolean }

function Results({ user }: { user: PortalUser | null }) {
  const [text, setText] = useState("")
  const q = text.trim().toLowerCase()
  const pipelinePins = usePins("pipeline-pins").pins
  const servicePins = usePins("service-pins").pins
  const appPins = usePins("application-pins").pins
  const options = { refetchInterval: false, retry: false } as const
  const projects = useDashboardQuery({ ...projectsQuery, ...options })
  const live = projects.data?.demo === false && !!q
  const mine = useDashboardQuery({
    ...mineQuery,
    ...options,
    enabled: projects.data?.demo === false && hasWorkspaceRole(user),
  })
  const apps = useDashboardQuery({ ...catalogQuery(user), ...options, enabled: live && !!user })
  const pipelines = useDashboardQuery({ ...pipelineDirectory, ...options, staleTime: 30000, enabled: live })
  const releases = useDashboardQuery({ ...deploymentSummaryQuery, ...options, enabled: live })
  const prefs = usePreferences(projects.data?.demo === false).data
  const groups: Record<string, Destination[]> = {
    "Favorites & recent": [],
    "Quick actions": [],
    Pages: [],
    Projects: [],
    Workspaces: [],
    Pipelines: [],
    Tools: [],
    Services: [],
  }
  groups.Pages = visibleNavigation(user).map(({ label, href }) => ({ label, href, context: "Page" }))
  if (projects.data?.demo === false && user?.admin) {
    groups.Pages.push({
      label: "Statistics",
      context: "Activity · Reports",
      href: "/activity?section=statistics",
    })
    for (const [path, label] of Object.entries({
      nodes: "Nodes",
      services: "Platform services",
      connections: "Connections",
      namespaces: "Namespaces",
    })) {
      groups.Pages.push({ label, context: "Infrastructure", href: "/infrastructure/" + path })
    }
    groups["Quick actions"].push({ label: "New project", href: "/projects/new", context: "Admin" })
  }
  const directory = [...(projects.data?.items ?? [])].sort(projectOrder(prefs))
  for (const project of directory) {
    const id = project.id
    const base = "/projects/" + encodeURIComponent(id)
    const info = prefs?.[id]
    const quick = (info?.favorite || info?.visited_at) && groups["Favorites & recent"].length < 5
    groups[quick ? "Favorites & recent" : "Projects"].push({
      label: project.name || id,
      favorite: info?.favorite,
      context: "Project · " + id,
      href: base,
    })
    if (projects.data?.demo !== false) continue
    if (canManageServices(user, id)) {
      groups["Quick actions"].push({
        label: "Register service",
        context: id,
        href: base + "/deployments?create=service",
      })
    }
    if (!hasWorkspaceRole(user, id)) continue
    if (mine.data?.enabled && mine.data.projects[id]?.images.length) {
      groups["Quick actions"].push({
        label: "New workspace",
        context: id,
        href: base + "/workspaces?create=workspace",
      })
    }
    if (!live) continue
    for (const w of mine.data?.projects[id]?.items ?? []) {
      groups.Workspaces.push({
        label: w.name,
        context: "Workspace · " + id,
        href: "/workspaces?" + new URLSearchParams({ project: id, workspace: w.id }),
      })
    }
  }
  if (live && user)
    for (const app of apps.data?.items ?? []) {
      const favorite = appPins.has(app.id)
      if (app.path) groups.Tools.push({ label: app.name, favorite, context: "Pipelines", href: app.path })
      if (user.admin)
        for (const { label, url } of launchLinks(app)) {
          groups.Tools.push({ label, favorite, context: "External tool ↗", href: url })
        }
    }
  if (live)
    for (const item of pipelines.data?.items ?? [])
      groups.Pipelines.push({
        label: item.dag,
        favorite: pipelinePins.has(item.project + "/" + item.dag),
        context: "Pipeline · " + item.project + " · " + (item.environment ?? "dev").toUpperCase(),
        href: pipelineLink(item),
      })
  if (live)
    for (const row of releases.data ?? []) {
      groups.Services.push({
        label: row.service,
        favorite: servicePins.has(row.project + "/" + row.service),
        context: row.project + " · " + row.environment.toUpperCase(),
        href: "/deployments?" + new URLSearchParams({ release: row.application }),
      })
    }
  const matches = Object.entries(groups)
    .map(([heading, items]) => ({
      heading,
      items: items
        .filter((item) =>
          q.split(/\s+/).every((token) => (item.label + " " + item.context).toLowerCase().includes(token)),
        )
        .sort(
          (a, b) =>
            Number(!!b.favorite) - Number(!!a.favorite) ||
            Number(b.label.toLowerCase().startsWith(q)) - Number(a.label.toLowerCase().startsWith(q)),
        )
        .slice(0, q || heading === "Pages" ? undefined : 5),
    }))
    .filter((group) => group.items.length)
  const pending =
    projects.isLoading ||
    (live && (apps.isLoading || mine.isLoading || pipelines.isLoading || releases.isLoading))
  const partial =
    projects.error ||
    (live &&
      (apps.error ||
        pipelines.error ||
        !!pipelines.data?.unavailable.length ||
        releases.error ||
        (hasWorkspaceRole(user) && (mine.error || Object.values(mine.data?.projects ?? {}).includes(null)))))
  return (
    <>
      <div className="flex items-center gap-2 border-b p-3">
        <Search className="size-4 text-muted-foreground" />
        <Input
          aria-label="Search portal"
          placeholder="Projects, workspaces, pipelines, services"
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="min-w-0 flex-1 border-0 shadow-none"
        />
        <Dialog.Close asChild>
          <Button size="icon" variant="ghost" aria-label="Close search">
            <X />
          </Button>
        </Dialog.Close>
      </div>
      <div role="status" className="px-4 text-xs text-muted-foreground">
        {pending
          ? "Searching…"
          : partial
            ? "Some results are unavailable."
            : matches.length
              ? ""
              : "No results. Try a project name or resource ID."}
      </div>
      <div className="min-h-0 overflow-y-auto p-2">
        {matches.map(({ heading, items }) => (
          <section key={heading} aria-label={heading}>
            <h3 className="px-3 pt-3 pb-1 text-xs font-semibold text-muted-foreground">{heading}</h3>
            {items.map((item) => (
              <Dialog.Close key={item.label + item.href} asChild>
                <Link
                  className="focus-ring flex min-h-10 flex-wrap items-center justify-between gap-2 rounded-md px-3 py-2 text-sm hover:bg-muted [overflow-wrap:anywhere]"
                  to={item.href}
                  target={item.href.startsWith("https://") ? "_blank" : undefined}
                  rel="noopener noreferrer"
                >
                  <span className="flex items-center gap-2 font-medium">
                    {item.favorite && (
                      <Star className="size-4 shrink-0 fill-favorite text-favorite" aria-label="Favorite" />
                    )}
                    {item.label}
                  </span>
                  <span className="text-xs text-muted-foreground">{item.context}</span>
                </Link>
              </Dialog.Close>
            ))}
          </section>
        ))}
      </div>
      <p className="hidden border-t px-5 py-3 text-xs text-muted-foreground sm:block">
        Arrow keys to navigate · Enter to open · Esc to close
      </p>
    </>
  )
}

export function QuickSearch({ user }: { user: PortalUser | null }) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "k" || event.isComposing) return
      if (!open && document.querySelector('[role="dialog"],[role="alertdialog"]')) return
      event.preventDefault()
      setOpen(!open)
    }
    document.addEventListener("keydown", shortcut)
    return () => document.removeEventListener("keydown", shortcut)
  }, [open])
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <Button
          size="sm"
          variant="ghost"
          className="text-muted-foreground lg:w-48 lg:justify-start lg:border lg:bg-muted/40 [&_kbd]:ml-auto"
          aria-label="Search portal"
          aria-keyshortcuts="Control+k Meta+k"
        >
          <Search />
          <span className="hidden lg:inline">Search…</span>
          <kbd className="hidden text-xs md:inline">
            {/Mac|iPhone|iPad/.test(navigator.platform) ? "Cmd K" : "Ctrl K"}
          </kbd>
        </Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-overlay/50" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed inset-x-3 top-[10dvh] z-50 mx-auto flex max-h-[75dvh] max-w-xl flex-col rounded-xl border bg-card shadow-xl"
          onKeyDown={(event) => {
            if (!["ArrowDown", "ArrowUp", "Enter"].includes(event.key) || event.nativeEvent.isComposing)
              return
            const targets = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("input,a"))
            const index = targets.indexOf(event.target as HTMLElement)
            if (index < 0) return
            if (event.key === "Enter") {
              if (index === 0) targets[1]?.click()
              return
            }
            event.preventDefault()
            targets[(index + (event.key === "ArrowDown" ? 1 : -1) + targets.length) % targets.length]?.focus()
          }}
        >
          <Dialog.Title className="sr-only">Search portal</Dialog.Title>
          <Results user={user} key={user?.id} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
