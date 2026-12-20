import {
  Activity, Rocket, Boxes, Database, FolderKanban, LayoutDashboard, Server, Settings2, Sparkles, Terminal,
  type LucideIcon,
} from "lucide-react"

export type NavigationItem = {
  label: string
  href: string
  icon: LucideIcon
  adminOnly?: boolean
  planned?: boolean
  showInSidebar?: boolean
}

export const navigation: NavigationItem[] = [
  { label: "Overview", href: "/", icon: LayoutDashboard, showInSidebar: true },
  { label: "Projects", href: "/projects", icon: FolderKanban, showInSidebar: true },
  { label: "Deployments", href: "/deployments", icon: Rocket, showInSidebar: true },
  { label: "Infrastructure", href: "/infrastructure", icon: Server, showInSidebar: true },
  { label: "Activity", href: "/activity", icon: Activity, showInSidebar: true, adminOnly: true },
  { label: "Workspaces", href: "/workspaces", icon: Terminal },
  { label: "DataOps", href: "/dataops", icon: Database, planned: true },
  { label: "MLOps", href: "/mlops", icon: Boxes, planned: true },
  { label: "LLMOps", href: "/llmops", icon: Sparkles, planned: true },
  { label: "Monitoring", href: "/monitoring", icon: Activity, planned: true },
  { label: "Administration", href: "/administration", icon: Settings2, planned: true },
]
