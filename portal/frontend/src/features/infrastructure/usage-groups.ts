import type { UsageGroup } from "./api"

export const usageGroups = {
  platform: { label: "Platform services", backgroundColor: "var(--group-platform)" },
  projects: { label: "Projects", backgroundColor: "var(--group-projects)" },
  system: { label: "System", backgroundColor: "var(--group-system)" },
  other: { label: "Other", backgroundColor: "var(--group-other)" },
} satisfies Record<UsageGroup["name"], { label: string; backgroundColor: string }>
