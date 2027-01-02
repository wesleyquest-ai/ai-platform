import { useQuery } from "@tanstack/react-query"
import { Link } from "react-router"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/operations/copy-button"
import { canManageServices } from "@/config/navigation"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { sessionQuery } from "../auth/api"
import { deploymentQuery } from "../deployments/api"
import { useWorkspaceChange } from "./use-workspace-change"
import type { Workspace } from "./api"

const run =
  "cd ~/fastapi && uv run --locked uvicorn app.main:app --reload --host 127.0.0.1 --port 8000 --root-path /proxy/8000"

export function WorkspaceApplication({ project, workspace: w }: { project: string; workspace: Workspace }) {
  const change = useWorkspaceChange(project, w.id)
  const owner = canManageServices(useQuery(sessionQuery).data?.user, project)
  const releases = useDashboardQuery(deploymentQuery(project))
  const matching = releases.data?.filter((r) => r.project === project && r.service === w.name)
  const dev = matching?.find((r) => r.environment === "dev")
  const base = "/projects/" + project + "/deployments?"
  const fastapi = w.starter === "fastapi"
  const command = fastapi ? run : "cd ~ && git clone " + w.repository
  const source = w.repository?.replace(/\.git$/, "")
  return (
    <section className="grid min-w-0 gap-4 rounded-xl border bg-card p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{fastapi ? "FastAPI · Python 3.12 · Port 8000" : "Git repository"}</h3>
        {fastapi && w.state === "Running" && (
          <div className="flex gap-2">
            {["Preview", "API docs"].map((label, i) => (
              <Button
                key={label}
                size="sm"
                variant="outline"
                disabled={change.isPending}
                onClick={() =>
                  change.mutate({ path: "/" + w.id + "/access/open", port: 8000, docs: i === 1 })
                }
              >
                {label}
              </Button>
            ))}
          </div>
        )}
      </div>
      {change.error && <p role="alert">{change.error.message}</p>}
      <div className="grid min-w-0 gap-2">
        <p>
          {fastapi
            ? "Run in the IDE terminal before opening Preview or API docs."
            : "Clone in the IDE terminal using your own Git credentials."}
        </p>
        <div className="flex min-w-0 flex-wrap items-center gap-2 rounded-lg bg-muted p-2">
          <code className="min-w-0 flex-1 basis-60 text-xs">{command}</code>
          <CopyButton text={command} label="Copy command" />
        </div>
        {fastapi && (
          <p className="text-xs text-muted-foreground">
            The first run needs package access. Only preview trusted code on the IDE origin.
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t pt-3">
        <h4 className="font-medium">Source</h4>
        {source ? (
          <a className="text-primary underline" href={source} target="_blank" rel="noreferrer">
            {source}
          </a>
        ) : (
          <span>Local Git repository</span>
        )}
        {fastapi && " · main"}
        {source && (
          <a
            className="ml-auto underline"
            href={source + (source.startsWith("https://github.com/") ? "/actions" : "/-/pipelines")}
            target="_blank"
            rel="noreferrer"
          >
            Build logs
          </a>
        )}
      </div>
      {fastapi && (
        <p className="text-muted-foreground">
          {!source && "Add a GitHub remote first. "}Push main to publish the dev image. See
          ~/fastapi/README.md for commands.
        </p>
      )}
      <div className="grid gap-2 border-t pt-3">
        <h4 className="font-medium">Project deployments · Service named {w.name}</h4>
        {releases.isError ? (
          <p role="status">Deployment status unavailable.</p>
        ) : !matching ? (
          <p>Checking deployments…</p>
        ) : (
          <>
            {(["dev", "prod"] as const).map((env) => {
              const release = matching.find((r) => r.environment === env)
              return (
                <div key={env} className="flex flex-wrap items-center gap-2">
                  <span>{env === "dev" ? "Development" : "Production"}</span>
                  <span className="text-muted-foreground">
                    {release ? release.health + " · " + release.sync : "Not registered"}
                  </span>
                  {release && (
                    <Link
                      className="ml-auto underline"
                      to={base + new URLSearchParams({ env, release: release.application })}
                    >
                      Open {env === "dev" ? "development" : "production"}
                    </Link>
                  )}
                </div>
              )
            })}
            {!dev &&
              (owner ? (
                <Button className="justify-self-start" size="sm" asChild>
                  <Link
                    to={base + "env=dev&create=service"}
                    state={{ starter: w.starter, name: w.name, source }}
                  >
                    Deploy to Development
                  </Link>
                </Button>
              ) : (
                <p>Ask a project owner to register the service.</p>
              ))}
            {dev && owner && (
              <p className="text-muted-foreground">
                Open development to configure automatic deployments or review a production promotion.
              </p>
            )}
          </>
        )}
        <Link className="justify-self-start underline" to={base.slice(0, -1)}>
          All project deployments
        </Link>
      </div>
    </section>
  )
}
