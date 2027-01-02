import { readPreference, savePreference } from "@/lib/storage"
import {activityKey} from "@/components/operations/api"
import { postApi } from "@/lib/api"
import { projectQuery } from "../projects/api"
import { sessionQuery } from "../auth/api"
import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query"
import { mineQuery, workspacePath, workspaceQuery } from "./api"

type Change = { path: string; body?: object; port?: number; previewPath?: string }

function recentKey(userId: string) {
  return "portal-last-workspace:" + userId
}

export function recentWorkspace(userId: string) {
  return readPreference(recentKey(userId))
}

function openEditor(url: string, ticket: string, preview: boolean) {
  const form = document.createElement("form")
  form.method = "post"
  form.action = url
  if (preview) {
    form.target = "_blank"
    form.rel = "noopener"
  }
  const field = document.createElement("input")
  field.type = "hidden"
  field.name = "ticket"
  field.value = ticket
  form.append(field)
  document.body.append(form)
  form.submit()
  form.remove()
}

export function useWorkspaceChange(project: string, id = "create") {
  const client = useQueryClient()
  const base = workspacePath(project)
  const mutationKey = ["workspace", project, id]
  const pending = useIsMutating({ mutationKey }) > 0
  const change = useMutation({
    mutationKey,
    retry: false,
    mutationFn: async ({ path, body, port, previewPath }: Change) => {
      const response = await postApi(
        base + path + (port ? "?" + new URLSearchParams({port:String(port), ...(previewPath ? {path:previewPath} : {})}) : ""),
        body,
        "Check the workspace settings.",
      )
      if (path === "" && body && "starter" in body) {
        const created: { id: string } = await response.json()
        return created.id
      }
      if (path.endsWith("/open")) {
        const result = await response.json()
        if (port === undefined) {
          const user = client.getQueryData(sessionQuery.queryKey)?.user
          if (user) {
            savePreference(recentKey(user.id), project + "/" + path.split("/")[1])
          }
        }
        openEditor(result.url, result.ticket, port !== undefined)
      }
    },
    onSettled: (_, __, variables) => {
      if (variables.path.endsWith("/open")) return
      void client.invalidateQueries(projectQuery(project))
      void client.invalidateQueries(workspaceQuery(project))
      void client.invalidateQueries({ queryKey: ["development", project] })
      void client.invalidateQueries(mineQuery)
      void client.invalidateQueries({ queryKey:activityKey })
    },
  })
  return { ...change, isPending: pending || change.isPending }
}
