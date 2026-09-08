import { Activity, Boxes, Database, LayoutDashboard, Workflow } from "lucide-react";
import Link from "next/link";

const navigation = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/workflows", label: "Workflows", icon: Workflow },
  { href: "/experiments", label: "Experiments", icon: Activity },
  { href: "/models", label: "Models", icon: Boxes },
  { href: "/datasets", label: "Datasets", icon: Database },
] as const;

export function DashboardShell({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[240px_1fr]">
      <aside className="border-b bg-card lg:min-h-screen lg:border-r lg:border-b-0">
        <div className="flex h-16 items-center gap-3 border-b px-6">
          <span className="grid size-8 place-items-center rounded-lg bg-primary text-sm font-bold text-primary-foreground">AI</span>
          <span className="font-semibold">AI Platform</span>
        </div>
        <nav aria-label="주요 메뉴" className="flex gap-1 overflow-x-auto p-3 lg:flex-col">
          {navigation.map(({ href, label, icon: Icon }) => (
            <Link key={href} href={href} className="flex shrink-0 items-center gap-3 rounded-md px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-2">
              <Icon aria-hidden="true" className="size-4" />{label}
            </Link>
          ))}
        </nav>
      </aside>
      <main className="p-5 sm:p-8 lg:p-10">{children}</main>
    </div>
  );
}

