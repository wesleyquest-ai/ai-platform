import type { Definition, Options } from "./management-api"
import type { Editor } from "./project-manager"
import { postApi } from "@/lib/api"

export type Change = {
  confirmation?: string
  action: string
  id: string
  previous?: Definition
  project?: Definition
}

export function validateId(id: string, options: Options) {
  if (!id) return "Enter a project ID."
  if (/\s/.test(id)) return "Spaces are not allowed in project IDs."
  if (!/^project-[a-z0-9](?:[a-z0-9-]{0,40}[a-z0-9])?$/.test(id))
    return "Start with project- and use lowercase English letters, digits and internal hyphens. Maximum 50 characters."
  if (options.projects[id]) return "This project ID is already in use."
  if (options.deleted?.includes(id)) return "Reserved project IDs cannot be reused."
}

export async function submit(
  change: Change,
): Promise<{ operation_id?: string; commit: string; url: string }> {
  const response = await postApi("/admin/projects", change, (status) =>
    status >= 500
      ? `Portal server error (HTTP ${status}). Check Activity and GitOps before retrying.`
      : `Project request failed (HTTP ${status}).`,
  )
  return response.json()
}

export function buildChange(
  editor: Editor,
  id: string,
  form: FormData,
  previous: Definition | undefined,
  resources: Pick<Definition, "development" | "production" | "storageQuota">,
): Change {
  const keepInfo = editor.mode === "resources" || editor.mode === "production"
  const description = keepInfo ? previous?.description : String(form.get("description") ?? "").trim()
  return {
    action: editor.mode === "create" ? "create" : "update",
    id,
    previous,
    project: {
      id,
      ...resources,
      ...(description ? { description } : {}),
      name: keepInfo && previous ? previous.name : String(form.get("name") ?? "").trim(),
    },
  }
}
