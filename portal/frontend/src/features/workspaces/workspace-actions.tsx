import { storageLabel, useStorageUsage } from "@/lib/storage-usage"
import {useRemovalSubmitted} from "@/components/common/resource-page"
import { Link } from "react-router"
import { useWorkspaceChange } from "./use-workspace-change"
import type { Workspace } from "./api"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { ConfirmAction } from "@/components/common/confirm-action"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Ellipsis, ExternalLink } from "lucide-react"
const progress: Record<string, string> = {
  start: "Starting…",
  stop: "Stopping…",
  restart: "Restarting…",
  delete: "Deleting…",
  open: "Opening…",
}

export function WorkspaceActions({
  project,
  workspace: w,
  compact = false,
  featured = false,
}: {
  project: string
  workspace: Workspace
  compact?: boolean
  featured?: boolean
}) {
  const removalSubmitted=useRemovalSubmitted()
  const change = useWorkspaceChange(project, w.id)
  const [preview, setPreview] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const usage = useStorageUsage(project, deleting)
  const used = usage.data?.used?.[w.id]
  const stopped = w.state === "Stopped"
  const running = w.state === "Running"
  const form = "/projects/" + project + "/workspaces?create=workspace&"
  const act = (action: string) => change.mutate({ path: `/${w.id}/${action}` })
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
      {deleting && (
        <ConfirmAction
          destructive
          title="Delete workspace"
          cancel={() => setDeleting(false)}
          description={`Permanently delete ${project} / ${w.name} and its private home? Home requested · ${storageLabel(w.home*2**30)}. Last measured · ${used == null ? "Unavailable" : storageLabel(used)}. Shared files will stay.`}
          confirm={() => {
            setDeleting(false)
            change.mutate({ path: "/" + w.id + "/delete" },{onSuccess:removalSubmitted})
          }}
        />
      )}
      {running && (
        <Button size={featured ? "default" : "sm"} disabled={change.isPending} onClick={() => act("access/open")}>
          Open IDE <ExternalLink />
        </Button>
      )}
      {stopped && (
        <Button size={featured ? "default" : "sm"} disabled={change.isPending} onClick={() => act("start")}>
          {featured ? "Start workspace" : "Start"}
        </Button>
      )}
      {!compact && (running || stopped || w.state === "Starting") && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="outline" aria-label={"Actions for " + w.name} disabled={change.isPending}>
              <Ellipsis />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem asChild>
              <Link to={form + "copy=" + w.id}>Copy settings</Link>
            </DropdownMenuItem>
            {stopped && w.version && (
              <DropdownMenuItem asChild>
                <Link to={form + "edit=" + w.id}>Edit settings</Link>
              </DropdownMenuItem>
            )}
            {running && (
              <DropdownMenuItem onSelect={() => setPreview(!preview)}>
                {preview ? "Close preview" : "Preview"}
              </DropdownMenuItem>
            )}
            {running && <DropdownMenuItem onSelect={() => act("restart")}>Restart</DropdownMenuItem>}
            {stopped ? (
              <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(true)}>
                Delete
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem onSelect={() => act("stop")}>Stop</DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {change.isPending && (
        <span role="status" className="text-xs text-muted-foreground">
          {progress[change.variables?.path.split("/").at(-1) ?? ""] ?? "Updating…"}
        </span>
      )}
      {change.error && (
        <span role="alert" className="w-full text-left text-xs text-destructive [overflow-wrap:anywhere]">
          {change.error.message}
        </span>
      )}
      {!compact && running && preview && (
        <form
          className="flex min-w-0 w-full flex-wrap items-center gap-3 rounded-lg border bg-muted/20 p-3 text-sm"
          onSubmit={(event) => {
            event.preventDefault()
            const port = Number(new FormData(event.currentTarget).get("port"))
            change.mutate({ path: `/${w.id}/access/open`, port })
          }}
        >
          <label className="flex flex-wrap items-center gap-2">
            Port
            <Input
              name="port"
              className="w-24"
              type="number"
              required
              min={1}
              max={65535}
              defaultValue={8000}
              onInput={(e) =>
                e.currentTarget.setCustomValidity(
                  e.currentTarget.valueAsNumber === 8080 ? "Port 8080 is reserved for the IDE." : "",
                )
              }
            />
          </label>
          <Button size="sm" type="submit" disabled={change.isPending}>
            Open in new tab <ExternalLink />
          </Button>
          <span className="text-xs text-muted-foreground">
            Only preview apps you trust. They share the IDE’s browser origin.
          </span>
        </form>
      )}
    </div>
  )
}
