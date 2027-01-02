import { fields, sizes, lastSettings, type Settings } from "./workspace-presets"
import { usePreference } from "@/hooks/use-preference"
import { useDashboardQuery, validationRefreshMs } from "@/lib/dashboard-query"
import { cpuLabel, memoryLabel, storageLabel } from "@/lib/format-compute"
import { ResourceLabel } from "@/components/common/resource-meter"
import { useState } from "react"
import { Choice, choices } from "@/components/common/filters"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { bounds, scale, toApi } from "@/lib/resource-units"
import { projectQuery } from "../projects/api"
import { SettingChanges } from "@/components/operations/setting-changes"
import type { Inventory, Workspace } from "./api"
import { workspaceBudget } from "./workspace-budget"
import { WorkspaceCapacity } from "./workspace-capacity"

const defaults = { cpu: 500, memory: 1024, gpu: 0, home: 10 }
const presetStyle =
  "focus-ring rounded-lg border bg-card p-3 text-left hover:bg-accent disabled:cursor-not-allowed disabled:bg-muted aria-pressed:border-primary aria-pressed:ring-1 aria-pressed:ring-primary"

export function WorkspaceForm({
  project,
  images,
  imageInfo,
  source,
  names,
  editing,
  busy,
  submit,
  edit,
}: {
  project: string
  source?: Workspace
  editing: boolean
  names: string[]
  imageInfo?: Inventory["image_info"]
  images: string[]
  busy: boolean
  edit: () => void
  submit: (
    data: Settings &
      Pick<Workspace, "starter" | "repository"> & { name: string; version?: Workspace["version"] },
  ) => void
}) {
  const [original] = useState(source)
  const [saved] = usePreference("workspace-defaults-" + project)
  const [initial] = useState(() => original ?? lastSettings(saved, images))
  const [image, setImage] = useState(initial?.image ?? images[0] ?? "")
  const [starter, setStarter] = useState<NonNullable<Workspace["starter"]>>("blank")
  const [repository, setRepository] = useState("")
  const [name, setName] = useState(editing ? original!.name : "")
  const validRepository =
    !repository ||
    starter === "blank" ||
    /^https:\/\/github[.]com\/[a-zA-Z0-9_][a-zA-Z0-9_.-]*\/[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(repository) ||
    (starter === "git" &&
      /^https:\/\/gitlab[.]com\/[a-zA-Z0-9_][a-zA-Z0-9_.-]*(\/[a-zA-Z0-9_][a-zA-Z0-9_.-]*)+$/.test(
        repository,
      ))
  const duplicate = !editing && names.includes(name)
  const [draft, setDraft] = useState(
    initial ? { cpu: initial.cpu, memory: initial.memory, gpu: initial.gpu, home: initial.home } : defaults,
  )
  const [resetCount, reset] = useState(0)
  const restored =
    !original &&
    initial &&
    !resetCount &&
    image === initial.image &&
    fields.every(([key]) => draft[key] === initial[key])
  const [custom, setCustom] = useState(!!initial)
  const unchanged =
    editing &&
    original &&
    image === original.image &&
    draft.cpu === original.cpu &&
    draft.memory === original.memory &&
    draft.gpu === original.gpu
  const stale = editing && source?.version !== original?.version
  const query = useDashboardQuery({ ...projectQuery(project), refetchInterval: validationRefreshMs })
  const entries =
    !query.isError && query.data && !query.data.demo
      ? query.data.quotas.find((q) => q.name === "project-capacity")?.entries
      : undefined

  const budget = workspaceBudget(entries)
  const rows = budget.preview(draft, editing)
  const selected = sizes.find(([, c, m]) => c === draft.cpu && m === draft.memory)?.[0]
  const disabled =
    busy ||
    duplicate ||
    !validRepository ||
    stale ||
    !!unchanged ||
    (!editing && rows.some((row) => row.blocked)) ||
    !images.includes(image) ||
    (!editing && query.isPending)
  function field([key, label, min, max]: (typeof fields)[number]) {
    return (
      <label key={key} className="block space-y-1">
        <ResourceLabel resource={key === "home" ? "storage" : key}>{label}</ResourceLabel>
        <Input
          key={resetCount}
          name={key}
          readOnly={editing && key === "home"}
          type="number"
          required
          {...bounds(key, min, max)}
          defaultValue={draft[key] / scale(key)}
          onChange={(e) => setDraft({ ...draft, [key]: toApi(key, e.target) })}
        />
      </label>
    )
  }
  return (
    <form
      onChangeCapture={edit}
      className="@container/form grid min-w-0 gap-4 rounded-xl border bg-muted/20 p-4 text-sm"
      onSubmit={(event) => {
        event.preventDefault()
        if (!disabled)
          submit({
            name,
            image,
            ...draft,
            ...(editing
              ? { version: original?.version }
              : starter === "blank"
                ? {}
                : { starter, ...(repository ? { repository } : {}) }),
          })
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-1">
        <h3 className="text-base font-semibold">
          {editing ? "Edit settings" : original ? "Copy settings from " + original.name : "New workspace"}
        </h3>
        <p className="text-muted-foreground">
          Project · {project}
          {restored && " · Last used settings"}
        </p>
        {!original && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => {
              edit()
              setImage(images[0] ?? "")
              setStarter("blank")
              setRepository("")
              setDraft(defaults)
              setCustom(false)
              reset((n) => n + 1)
            }}
          >
            Reset to defaults
          </Button>
        )}
      </div>
      <div className="grid gap-4 @lg/form:grid-cols-2">
        <label className="space-y-1">
          <span>Workspace name</span>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            readOnly={editing}
            name="name"
            required
            maxLength={32}
            pattern="[a-z][a-z0-9\-]{0,31}"
            placeholder="model-research"
          />
          <span className="text-xs text-muted-foreground">
            {editing
              ? "Settings apply on next start."
              : duplicate
                ? "Choose a different name."
                : original
                  ? "New private home. Files are not copied."
                  : "Lowercase letters, digits and hyphens. Start with a letter."}
          </span>
        </label>
        <div className="min-w-0 space-y-1">
          <span>Development environment</span>
          <Choice
            searchable
            label="Image"
            className="w-full"
            value={image}
            options={choices(editing && original?.starter === "fastapi" ? ["python"] : images)}
            onChange={(value) => {
              edit()
              setImage(value)
              if (starter === "fastapi" && value !== "python") setStarter("blank")
            }}
          />
          {imageInfo?.[image] && (
            <p className="text-xs text-muted-foreground break-words">
              {imageInfo[image].notes} <code>{imageInfo[image].digest}</code>
            </p>
          )}
          {!images.includes(image) && <p role="alert">Choose an available image.</p>}
        </div>
      </div>
      {!editing && (
        <fieldset className="min-w-0 space-y-2">
          <legend className="font-medium">Starter</legend>
          <div className="grid gap-2 @lg/form:grid-cols-3">
            {(
              [
                ["blank", "Blank", "Empty private home"],
                ["fastapi", "FastAPI", "Python 3.12 · Dockerfile · GitHub Actions"],
                ["git", "Git repository", "Clone from the IDE terminal"],
              ] as const
            ).map(([key, title, hint]) => (
              <button
                key={key}
                type="button"
                className={presetStyle}
                disabled={key === "fastapi" && !images.includes("python")}
                aria-pressed={starter === key}
                onClick={() => {
                  edit()
                  setStarter(key)
                  if (key === "fastapi") setImage("python")
                }}
              >
                <strong className="block font-semibold">{title}</strong>
                <span className="text-xs text-muted-foreground">{hint}</span>
              </button>
            ))}
          </div>
          {starter !== "blank" && (
            <label className="block space-y-1">
              {starter === "fastapi" ? "Empty GitHub repository (optional)" : "GitHub or GitLab repository"}
              <Input
                type="url"
                maxLength={256}
                required={starter === "git"}
                aria-invalid={!validRepository}
                placeholder="https://github.com/team/my-api"
                value={repository}
                onChange={(e) => setRepository(e.target.value.trim())}
              />
              <span className="text-xs text-muted-foreground">
                {starter === "fastapi" && "Creates ~/fastapi on main. An optional URL sets origin. "}
                Use an HTTPS URL without credentials.
              </span>
              {!validRepository && (
                <span role="alert" className="block text-destructive">
                  Check the repository URL and remove any credentials or query parameters.
                </span>
              )}
            </label>
          )}
        </fieldset>
      )}
      <fieldset className="min-w-0 space-y-3">
        <legend className="font-medium">Resources</legend>
        <div className="grid grid-cols-2 gap-2 @2xl/form:grid-cols-4">
          {sizes.map(([label, c, m]) => {
            const reason = budget.compute(c, m).find((r) => r.blocked)
            return (
              <button
                type="button"
                key={label}
                disabled={!editing && !!reason}
                aria-pressed={(editing || !reason) && !custom && selected === label}
                className={presetStyle}
                onClick={() => {
                  edit()
                  setCustom(false)
                  setDraft({ ...draft, cpu: c, memory: m })
                }}
              >
                <strong className="block font-semibold">{label}</strong>
                <span className="text-xs text-muted-foreground">
                  {cpuLabel(c / 1000)} · {memoryLabel(m * 2 ** 20)}
                </span>
                {reason && (
                  <span className="mt-1 block text-xs text-destructive">{reason.label} exceeds quota</span>
                )}
              </button>
            )
          })}
          <button type="button" aria-pressed={custom} onClick={() => setCustom(true)} className={presetStyle}>
            <strong className="block font-semibold">Custom</strong>
            <span className="text-xs text-muted-foreground">Set CPU and memory</span>
          </button>
        </div>
        {custom && (
          <div className="grid grid-cols-2 gap-3">
            {field(fields[0])}
            {field(fields[1])}
          </div>
        )}
      </fieldset>
      <div className="grid gap-4 @lg/form:grid-cols-2">
        <div>
          {field(fields[3])}
          <p className="mt-1 text-xs text-muted-foreground">Home storage stays allocated when stopped.</p>
        </div>
        <details className="space-y-2">
          <summary className="cursor-pointer font-medium">
            Advanced settings{draft.gpu ? " · " + draft.gpu + (draft.gpu === 1 ? " GPU" : " GPUs") : ""}
          </summary>
          {field(fields[2])}
        </details>
      </div>
      {editing && original && !unchanged && (
        <section className="rounded-lg border bg-card p-3">
          <h4 className="mb-1 font-medium">Changes on next start</h4>
          <SettingChanges
            onlyDiff
            target={{
              ...draft,
              image,
              before_cpu: original.cpu,
              before_memory: original.memory,
              before_gpu: original.gpu,
              before_image: original.image,
            }}
          />
        </section>
      )}
      {stale && <p role="alert">Settings changed. Reopen the form to load the latest values.</p>}
      <WorkspaceCapacity
        editing={editing}
        project={project}
        rows={rows}
        draft={draft}
        pending={query.isPending}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-xs text-muted-foreground">
          Private home · /project shared · /shared read-only
        </span>
        {!editing && (
          <span className="text-sm font-medium tabular-nums">
            {cpuLabel(draft.cpu / 1000)} · {memoryLabel(draft.memory * 2 ** 20)} memory ·{" "}
            {storageLabel(draft.home * 2 ** 30)} home · {draft.gpu} {draft.gpu === 1 ? "GPU" : "GPUs"}
          </span>
        )}
        <Button disabled={disabled}>
          {editing ? (busy ? "Saving…" : "Save settings") : busy ? "Creating…" : "Create workspace"}
        </Button>
      </div>
    </form>
  )
}
