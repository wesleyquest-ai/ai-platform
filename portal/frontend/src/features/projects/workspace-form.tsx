import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Choice, choices } from "@/components/common/filters"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { bounds, scale, toApi } from "@/lib/resource-units"
import { projectQuery } from "./api"
import { quantity } from "./quota-meter"

const sizes = [
  ["Small", 500, 1024],
  ["Medium", 2000, 4096],
  ["Large", 4000, 8192],
] as const
const fields = [
  ["cpu", "CPU (cores)", 100, 128000],
  ["memory", "Memory (GiB)", 256, 1048576],
  ["gpu", "GPU", 0, 16],
  ["home", "Home (GiB)", 1, 4096],
] as const

export function WorkspaceForm({
  project,
  images,
  busy,
  submit,
}: {
  project: string
  images: string[]
  busy: boolean
  submit: (data: object) => void
}) {
  const [image, setImage] = useState(images[0] ?? "")
  const [draft, setDraft] = useState({ cpu: 500, memory: 1024, gpu: 0, home: 10 })
  const [version, reset] = useState(0)
  const query = useQuery({ ...projectQuery(project), refetchInterval: 15000 })
  const entries =
    !query.isError && query.data && !query.data.demo
      ? query.data.quotas.find((q) => q.name === "project-capacity")?.entries
      : undefined
  function available(key: string) {
    const item = entries?.find((e) => e.resource === key || key === "requests." + e.resource)
    const hard = quantity(item?.hard),
      used = quantity(item?.used)
    if (hard == null || used == null) return null
    // Compare CPU in whole millicores to avoid rejecting a request at the exact boundary.
    return Math.max(0, key.endsWith(".cpu") ? Math.round(hard * 1000) - Math.round(used * 1000) : hard - used)
  }
  const cpu = available("requests.cpu"),
    memory = available("requests.memory")
  const checks = [
    ["CPU requests", cpu, draft.cpu],
    ["CPU limits", available("limits.cpu"), draft.cpu],
    ["Memory requests", memory, draft.memory * 2 ** 20],
    ["Memory limits", available("limits.memory"), draft.memory * 2 ** 20],
    ["Storage", available("requests.storage"), draft.home * 2 ** 30],
    ["Pods", available("pods"), 1],
    ["PVCs", available("persistentvolumeclaims"), 1],
  ] as const
  const exceeded = checks.filter(([, left, needed]) => left != null && needed > left)
  return (
    <form
      className="grid min-w-0 gap-3 rounded-lg border bg-muted/20 p-4 text-sm sm:grid-cols-4"
      onSubmit={(e) => {
        e.preventDefault()
        const name = new FormData(e.currentTarget).get("name")
        if (images.includes(image) && !busy && !exceeded.length) submit({ name, image, ...draft })
      }}
    >
      <label className="space-y-1 sm:col-span-2">
        Name
        <Input
          name="name"
          required
          maxLength={32}
          pattern="[a-z][a-z0-9\-]{0,31}"
          placeholder="model-research"
        />
        <span className="text-xs text-muted-foreground">
          Start with a letter. Use lowercase letters, digits and hyphens.
        </span>
      </label>
      <div className="space-y-1 sm:col-span-2">
        Image
        <Choice
          searchable
          label="Image"
          className="w-full"
          value={image}
          options={choices(images)}
          onChange={setImage}
        />
        {!images.includes(image) && <p role="alert">Choose an available image.</p>}
      </div>
      <div className="col-span-full flex flex-wrap gap-2">
        {sizes.map(([label, c, m]) => (
          <Button
            type="button"
            variant="outline"
            size="sm"
            key={label}
            aria-pressed={draft.cpu === c && draft.memory === m}
            className="aria-pressed:border-primary aria-pressed:bg-accent"
            onClick={() => {
              setDraft({ ...draft, cpu: c, memory: m })
              reset((v) => v + 1)
            }}
          >
            {label} · {c / 1000} cores · {m / 1024} GiB
          </Button>
        ))}
      </div>
      {fields.map(([key, label, min, max]) => (
        <label key={key} className="space-y-1">
          {label}
          <Input
            key={key === "cpu" || key === "memory" ? version : key}
            name={key}
            type="number"
            required
            {...bounds(key, min, max)}
            defaultValue={draft[key] / scale(key)}
            onChange={(e) => setDraft({ ...draft, [key]: toApi(key, e.target) })}
          />
        </label>
      ))}
      <p className="col-span-full text-muted-foreground">
        Remaining project requests · {cpu == null ? "—" : cpu / 1000} cores ·{" "}
        {memory == null ? "—" : memory / 2 ** 30} GiB
      </p>
      {(!entries || cpu == null || memory == null) && (
        <p role="status" className="col-span-full text-xs text-muted-foreground">
          {query.isPending
            ? "Checking project quota…"
            : "Some quota data is unavailable. Kubernetes checks requests on submission."}
        </p>
      )}
      {!!exceeded.length && (
        <p role="alert" className="col-span-full text-destructive">
          Exceeds project quota · {exceeded.map(([label]) => label).join(", ")}
        </p>
      )}
      <div className="col-span-full flex flex-wrap items-center justify-between gap-3">
        <span className="text-muted-foreground">Private home · /project shared · /shared read-only</span>
        <Button size="sm" disabled={busy || !!exceeded.length || !images.includes(image)}>
          {busy ? "Creating…" : "Create workspace"}
        </Button>
      </div>
    </form>
  )
}
