import { useDraftGuard } from "@/components/common/unsaved-changes"
import { activityKey } from "@/components/operations/api"
import { useDashboardQuery, validationRefreshMs } from "@/lib/dashboard-query"
import { Link } from "react-router"
import { useQueryClient } from "@tanstack/react-query"
import { apiQuery, postApi } from "@/lib/api"
import { Choice } from "@/components/common/filters"
import { Button } from "@/components/ui/button"
import { Card, CardDescription, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { useState } from "react"
import { QueryFeedback } from "@/components/common/feedback"
import { base, catalog, type Config, type Rule } from "./registry-api"
const labelStyle = "grid min-w-0 grid-cols-1 gap-2 text-sm font-medium"
const hint = "text-sm text-muted-foreground"

export function ProjectRegistry({ project }: { project: string }) {
  const query = useDashboardQuery(catalog)
  const live = useDashboardQuery({
    ...apiQuery<Record<string, { scope: string; mode: string; profile: string }>>(
      base + "/projects/" + project,
    ),
    refetchInterval: validationRefreshMs,
  })
  const [message, setMessage] = useState("")
  if (!query.data?.profiles) return <QueryFeedback query={query} />
  return (
    <Card className="min-w-0 gap-4 p-4 shadow-none">
      <CardTitle>Service registry</CardTitle>
      <CardDescription>
        Manual pull secrets are preserved. Existing service image addresses stay unchanged.{" "}
        <Link className="underline" to="/registries">
          Manage registries
        </Link>
      </CardDescription>
      {query.error && <QueryFeedback query={query}/>}
      <div className="grid gap-3 @3xl/main:grid-cols-2">
        {Object.entries(live.data ?? {}).map(([env, current]) => (
          <div key={env} className="min-w-0 rounded-md border p-3 text-sm [overflow-wrap:anywhere]">
            <p className="font-medium">
              {env === "dev" ? "Development" : "Production"} · {current.mode} {current.profile}
            </p>
            <p className="break-all font-mono text-xs text-muted-foreground">
              {current.scope || "No repository scope reported"}
            </p>
          </div>
        ))}
      </div>
      {live.error && <p role="alert">Unable to read active pull settings.</p>}
      {message && (
        <p className={hint} role="status">
          {message}
        </p>
      )}
      <Assignment notify={setMessage} project={project} config={query.data} />
    </Card>
  )
}

function Assignment({
  project,
  config,
  notify,
}: {
  project: string
  config: Config
  notify: (message: string) => void
}) {
  const client = useQueryClient()
  const initial = config.projects[project] ?? { dev: "", prod: "", path: "" }
  const [draft, setDraft] = useState<{ rule: Rule; revision: number }>()
  const rule = draft?.rule ?? initial
  const guard = useDraftGuard()
  const conflict = !!draft && draft.revision !== config.revision
  function update(next: Rule) {
    if (next.dev === initial.dev && next.prod === initial.prod && next.path === initial.path) {
      guard.finish()
      setDraft(undefined)
    } else {
      guard.edit()
      setDraft({ rule: next, revision: draft?.revision ?? config.revision })
    }
    notify("")
    setError("")
  }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const options = Object.entries(config.profiles).map(
    ([id, p]) => [id, id + " · " + p.host + "/" + p.path] as const,
  )
  if (!options.length && !draft) return <p className={hint}>Using existing cluster settings.</p>
  async function save() {
    setBusy(true)
    setError("")
    try {
      notify("")
      await postApi(
        base + "/projects/" + project,
        { ...rule, revision: config.revision },
        "Unable to save registry settings.",
      )
      guard.finish()
      setDraft(undefined)
      notify("Settings saved. Active scopes above refresh automatically after synchronization.")
      void client.invalidateQueries({ queryKey: activityKey })
      await client.invalidateQueries({ queryKey: catalog.queryKey })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <fieldset disabled={busy} className="grid min-w-0 gap-4 @3xl/main:grid-cols-2">
      {guard.prompt}
      <div className={labelStyle}>
        Development
        <Choice
          label="Development registry"
          className="w-full min-w-0"
          value={rule.dev}
          options={[
            ["", "Inherit project rule or default" + (config.default ? " · " + config.default : "")],
            ...options,
          ]}
          onChange={(dev) => update({ ...rule, dev, path: "" })}
        />
      </div>
      <div className={labelStyle}>
        Production
        <Choice
          label="Production registry"
          className="w-full min-w-0"
          value={rule.prod}
          options={[["", "Same as development"], ...options]}
          onChange={(prod) => update({ ...rule, prod })}
        />
      </div>
      {rule.dev && (
        <label className={labelStyle + " @3xl/main:col-span-2"}>
          Narrow both environments to a repository or prefix (optional)
          <Input
            value={rule.path}
            onChange={(e) => update({ ...rule, path: e.target.value })}
            placeholder={config.profiles[rule.dev]?.path.replace("{project}", project)}
          />
        </label>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive @3xl/main:col-span-2">
          {error}
        </p>
      )}
      {conflict && (
        <p role="alert" className="text-sm text-warning @3xl/main:col-span-2">
          Registry settings changed elsewhere. Reset to load the latest settings.
        </p>
      )}
      <div className="flex flex-wrap gap-2 @3xl/main:col-span-2">
        <Button className="w-fit" disabled={!draft || busy || conflict} onClick={save}>
          {busy ? "Saving…" : "Save registry settings"}
        </Button>
        {draft && (
          <Button variant="outline" onClick={() => guard.request(() => setDraft(undefined))}>
            Reset
          </Button>
        )}
      </div>
    </fieldset>
  )
}
