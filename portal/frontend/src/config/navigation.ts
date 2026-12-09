import {
  Activity, Boxes, Database, FolderKanban, LayoutDashboard, Server, Settings2, Sparkles, Terminal,
  type LucideIcon,
} from "lucide-react"

export type NavigationItem = {
  label: string
  href: string
  icon: LucideIcon
  planned?: boolean
}

export const navigation: { label: string; items: NavigationItem[] }[] = [
  { label: "General", items: [
    { label: "Overview", href: "/", icon: LayoutDashboard },
    { label: "Projects", href: "/projects", icon: FolderKanban },
    { label: "Workspaces", href: "/workspaces", icon: Terminal },
  ] },
  { label: "AI Platform", items: [
    { label: "DataOps", href: "/dataops", icon: Database, planned: true },
    { label: "MLOps", href: "/mlops", icon: Boxes, planned: true },
    { label: "LLMOps", href: "/llmops", icon: Sparkles, planned: true },
  ] },
  { label: "Operations", items: [
    { label: "Infrastructure", href: "/infrastructure", icon: Server, planned: true },
    { label: "Monitoring", href: "/monitoring", icon: Activity, planned: true },
    { label: "Administration", href: "/administration", icon: Settings2, planned: true },
  ] },
]
