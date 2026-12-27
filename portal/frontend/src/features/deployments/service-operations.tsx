import { History } from "lucide-react"
import { Link, useSearchParams } from "react-router"
import { useQueryClient } from "@tanstack/react-query"
import { OperationSheet } from "@/components/operations/operation-sheet"
import { Button } from "@/components/ui/button"
import { deploymentKey } from "./api"

export function useServiceProgress() {
  const [, setParams] = useSearchParams()
  const client = useQueryClient()
  return (result: { operation_id: string }) => {
    void client.invalidateQueries({ queryKey: ["activity"] })
    void client.invalidateQueries({ queryKey: deploymentKey })
    if (!result.operation_id) return
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.delete("release")
        next.delete("create")
        next.set("operation", result.operation_id)
        return next
      },
      { replace: true },
    )
  }
}

export function ServiceOperations({ project }: { project?: string }) {
  const params = new URLSearchParams({resource:"deployment"})
  if (project) params.set("project",project)
  return <>
    <OperationSheet service />
    <Button variant="outline" asChild><Link aria-label="Deployment activity" to={"/activity?"+params}><History/>Activity</Link></Button>
  </>
}
