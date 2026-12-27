import { useQuery } from "@tanstack/react-query"
import { useState } from "react"
import { Choice, choices } from "@/components/common/filters"
import { QueryFeedback } from "@/components/common/feedback"
import { apiQuery } from "@/lib/api"
import { projectsQuery } from "../projects/api"
import { useRepositories, RepositoryPicker } from "../deployments/repository-picker"
import { ImagePicker } from "../deployments/image-picker"

export function RegistryImages({ name }: { name: string }) {
  const [expanded, expand] = useState("")
  const projects = useQuery(projectsQuery)
  const [project, setProject] = useState("")
  const live = useQuery({
    ...apiQuery<Record<string, { profile: string; scope: string }>>("/admin/registries/projects/" + project),
    enabled: !!project,
    retry: false,
  })
  const environments = Object.entries(live.data ?? {}).filter(([, config]) => config.profile === name)
  return (
    <div className="min-w-0 space-y-4 border-t pt-4 text-sm">
      <h3 className="font-semibold">Images by project</h3>
      <Choice
        label="Image project"
        searchable
        value={project}
        options={[["", "Choose project"], ...choices(projects.data?.items.map((p) => p.id) ?? [])]}
        onChange={(id) => {
          setProject(id)
          expand("")
        }}
      />
      <QueryFeedback query={projects} />
      {project && <QueryFeedback query={live} />}
      {live.data &&
        !live.error &&
        (!environments.length ? (
          <p role="status">No active environment for this registry in this project.</p>
        ) : (
          environments.map(([env, config]) => (
            <details
              className="min-w-0 rounded-lg border p-3"
              key={project + env + config.scope}
              open={expanded === env}
              onToggle={(e) => {
                if (e.currentTarget.open) expand(env)
                else expand((v) => (v === env ? "" : v))
              }}
            >
              <summary className="cursor-pointer break-all font-medium">
                {env.toUpperCase()} · {config.scope}
              </summary>
              {expanded === env && <Repositories project={project} env={env} scope={config.scope} />}
            </details>
          ))
        ))}
    </div>
  )
}
function Repositories({ project, env, scope }: { project: string; env: string; scope: string }) {
  const catalog = useRepositories(project, env)
  const [value, select] = useState("")
  const repository = catalog.exact ? catalog.scope : value
  if (catalog.query.error) return <QueryFeedback query={catalog.query} />
  if (catalog.query.data && catalog.scope !== scope)
    return <p role="alert">Repository scope changed. Refresh the page.</p>
  return (
    <div className="mt-4 min-w-0 space-y-4">
      <RepositoryPicker catalog={catalog} known={[]} value={value} select={select} />
      {repository && (
        <ImagePicker
          key={repository}
          project={project}
          env={env}
          repository={repository}
          readOnly
          autoBrowse={catalog.exact}
        />
      )}
    </div>
  )
}
