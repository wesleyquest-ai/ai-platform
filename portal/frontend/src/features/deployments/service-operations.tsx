import { activityKey } from "@/components/operations/api"
import { History } from "lucide-react"
import { Link, useNavigate } from "react-router"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Button } from "@/components/ui/button"
import { type Release, deploymentKey } from "./api"

export function useServiceProgress() {
  const navigate = useNavigate()
  const client = useQueryClient()
  return (result: { operation_id: string }, stay=false) => {
    void client.invalidateQueries({ queryKey: activityKey })
    void client.invalidateQueries({ queryKey: deploymentKey })
    if (stay||!result.operation_id) return
    void navigate("/activity?" + new URLSearchParams({ resource: "deployment", operation: result.operation_id }), {
      replace: true,
    })
  }
}

export function releasePath(row: Release) {
  return "/projects/" + row.project + "/releases/" + row.environment + "/" + row.service
}

// Finish local drafts before navigating. Never replay a write after a network failure.
export function useServiceChange<T extends { operation_id: string }>({
  mutationFn,
  stay=false,
  onSuccess,
  row,
}: {
  stay?:boolean
  mutationFn: () => Promise<T>
  onSuccess: () => void
  row?: Release
}) {
  const progress = useServiceProgress()
  const client = useQueryClient()
  return useMutation({
    retry: false,
    mutationFn,
    onSuccess: (result) => {
      onSuccess()
      if (row) void client.invalidateQueries({ queryKey: [releasePath(row)] })
      progress(result,stay)
    },
  })
}

export function ServiceOperations({ project }: { project?: string }) {
  const params = new URLSearchParams({ resource: "deployment" })
  if (project) params.set("project", project)
  return (
    <Button variant="outline" asChild>
      <Link aria-label="Deployment activity" to={"/activity?" + params}>
        <History />
        Activity
      </Link>
    </Button>
  )
}
