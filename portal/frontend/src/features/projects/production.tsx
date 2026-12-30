import { Link } from "react-router"
import { apiQuery } from "@/lib/api"
import type { KubernetesProjectDetail } from "./api"

export type Environment =
  | { configured: false }
  | {
      configured: true
      namespace: string
      state: string
      status: KubernetesProjectDetail["status"]
      quotas?: KubernetesProjectDetail["quotas"]
      pods?: KubernetesProjectDetail["pods"]
    }
export const productionQuery = (id: string) => apiQuery<Environment>("/projects/" + id + "/production")

export function ProductionSetup({ id, admin }: { id: string; admin: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
      Production · Not configured
      {admin && (
        <Link className="text-primary underline" to={"/projects/" + id + "/settings?section=production"}>
          Configure production
        </Link>
      )}
    </div>
  )
}
