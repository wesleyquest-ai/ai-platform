import { Choice } from "@/components/common/filters"

const modes = [
  ["internal", "Internal"],
  ["authenticated", "Authenticated"],
  ["public", "Public"],
] as const
const descriptions: Record<string, string> = {
  internal: "Cluster only. Network policies control internal access.",
  authenticated: "External HTTPS for project members and platform administrators signed in through Keycloak.",
  public: "Anyone who can reach this URL can access the service without signing in to Portal.",
}

export const modeName = (value = "internal") => modes.find(([key]) => key === value)?.[1]

export function ServiceExposure({ value, onChange }: { value: string; onChange: (mode: string) => void }) {
  return <div className="space-y-2">
    <div className="flex items-center justify-between gap-3">
      <span>Service access</span>
      <Choice label="Service access" options={modes} value={value} onChange={onChange} />
    </div>
    <p className={value === "public" ? "font-medium text-destructive" : "text-muted-foreground"}>
      {descriptions[value]}
    </p>
  </div>
}
