import { dashboardRefreshMs, validationRefreshMs } from "@/lib/dashboard-query"
import { cpuLabel, memoryLabel } from "@/lib/format-compute"
import { resourceColor } from "@/components/common/resource-meter"
import { useEffect, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Check, TriangleAlert } from "lucide-react"
import { Choice, choices } from "@/components/common/filters"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { apiQuery } from "@/lib/api"
import { bounds, scale, toApi } from "@/lib/resource-units"
import { projectQuery } from "../projects/api"
import { quantity, quotaLabel } from "../projects/quota-meter"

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

function Placement({ project, cpu, memory, gpu }: { project: string; cpu: number; memory: number; gpu: number }) {
  const path = `/projects/${encodeURIComponent(project)}/workspaces/capacity?cpu=${cpu}&memory=${memory}&gpu=${gpu}`
  const [debouncedPath, setDebouncedPath] = useState(path)
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedPath(path), 450)
    return () => clearTimeout(timer)
  }, [path])
  const valid = cpu >= 100 && cpu <= 128000 && memory >= 256 && memory <= 1048576 && Number.isInteger(gpu) && gpu >= 0 && gpu <= 16
  const query = useQuery({
    ...apiQuery<{ fits: boolean | null }>(debouncedPath),
    enabled: valid && debouncedPath === path,
    refetchInterval: dashboardRefreshMs,
  })
  if (!valid) return null
  if (debouncedPath !== path || query.isPending) return <p>Checking node capacity…</p>
  const fits = query.isError ? null : query.data.fits
  return <div className="space-y-1">
    {fits == null ? <p>Node capacity unavailable. Placement will be checked at startup.</p>
      : fits ? <p className="flex items-center gap-1"><Check className="size-4" />{gpu ? "CPU, memory and GPU" : "CPU and memory"} appear to fit on one node.</p>
      : <p className="flex items-start gap-1 font-medium text-warning">
        <TriangleAlert className="size-4 shrink-0" />No single node currently has enough room. Choose a smaller size or expect a wait.
      </p>}
    <p className="text-xs text-muted-foreground">Estimate only. Storage and scheduling rules can affect startup.</p>
  </div>
}

export function WorkspaceForm({ project, images, busy, submit, edit }: {
  project: string; images: string[]; busy: boolean; edit: () => void; submit: (data: object) => void
}) {
  const [image, setImage] = useState(images[0] ?? "")
  const [draft, setDraft] = useState({ cpu: 500, memory: 1024, gpu: 0, home: 10 })
  const [custom, setCustom] = useState(false)
  const query = useQuery({ ...projectQuery(project), refetchInterval: validationRefreshMs })
  const entries = !query.isError && query.data && !query.data.demo
    ? query.data.quotas.find(q => q.name === "project-capacity")?.entries : undefined

  function available(key: string) {
    const values = entries?.filter(e => e.resource === key || key === "requests." + e.resource)
      .flatMap(item => {
        const hard = quantity(item.hard), used = quantity(item.used)
        if (hard == null || used == null) return []
        return [key.endsWith(".cpu") ? Math.round(hard * 1000) - Math.round(used * 1000) : hard - used]
      })
    return values?.length ? Math.max(0, Math.min(...values)) : null
  }
  const cpu = available("requests.cpu"), memory = available("requests.memory")
  function computeIssues(c: number, m: number) {
    const issues: string[] = []
    for (const key of ["requests.cpu", "limits.cpu", "requests.memory", "limits.memory"]) {
      const left = available(key)
      const isCpu = key.endsWith("cpu")
      if (left != null && left < (isCpu ? c : m * 2 ** 20)) {
        const name = isCpu ? "CPU" : "Memory"
        issues.push(name + (key.startsWith("limits") ? " limit" : " requests") + " · " +
          quotaLabel(key, isCpu ? left / 1000 : left) + " left")
      }
    }
    return issues
  }
  const storage = available("requests.storage")
  const issues = computeIssues(draft.cpu, draft.memory)
  const checks = [
    ["requests.storage", "Storage", draft.home * 2 ** 30],
    ["requests.nvidia.com/gpu", "GPU", draft.gpu],
    ["pods", "Pods", 1],
    ["persistentvolumeclaims", "Volume claims", 1],
  ] as const
  for (const [key, label, needed] of checks) {
    const left = available(key)
    if (left != null && left < needed) issues.push(label + " · " + quotaLabel(key, left) + " left")
  }
  const selected = sizes.find(([,c,m]) => c === draft.cpu && m === draft.memory)?.[0]
  const disabled = busy || !!issues.length || !images.includes(image) || query.isPending
  function field([key, label, min, max]: typeof fields[number]) {
    return <label key={key} className="block space-y-1">
      <span className="flex items-center gap-1.5">
        <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: resourceColor(key === "home" ? "storage" : key) }} />
        {label}
      </span>
      <Input name={key} type="number" required {...bounds(key, min, max)}
        defaultValue={draft[key] / scale(key)}
        onChange={e => setDraft({ ...draft, [key]: toApi(key, e.target) })} />
    </label>
  }
  return <form onChangeCapture={edit} className="@container/form grid min-w-0 gap-5 rounded-xl border bg-muted/20 p-4 text-sm"
    onSubmit={event => {
      event.preventDefault()
      const name = new FormData(event.currentTarget).get("name")
      if (!disabled) submit({ name, image, ...draft })
    }}>
    <div>
      <h3 className="text-base font-semibold">New workspace</h3>
      <p className="text-muted-foreground">Project · {project}</p>
    </div>
    <div className="grid gap-4 @lg/form:grid-cols-2">
      <label className="space-y-1">
        <span>Workspace name</span>
        <Input name="name" required maxLength={32} pattern="[a-z][a-z0-9\-]{0,31}" placeholder="model-research" />
        <span className="text-xs text-muted-foreground">Start with a lowercase letter. Use lowercase letters, digits and hyphens.</span>
      </label>
      <div className="min-w-0 space-y-1">
        <span>Development environment</span>
        <Choice searchable label="Image" className="w-full" value={image} options={choices(images)} onChange={value=>{edit();setImage(value)}} />
        {!images.includes(image) && <p role="alert">Choose an available image.</p>}
      </div>
    </div>
    <fieldset className="min-w-0 space-y-3">
      <legend className="font-medium">Resources</legend>
      <div className="grid grid-cols-2 gap-2 @2xl/form:grid-cols-4">
        {sizes.map(([label, c, m]) => {
          const reason = computeIssues(c, m)[0]
          return <button type="button" key={label} disabled={!!reason} aria-pressed={!reason && !custom && selected === label}
            className="focus-ring rounded-lg border bg-card p-3 text-left hover:bg-accent disabled:cursor-not-allowed disabled:bg-muted aria-pressed:border-primary aria-pressed:ring-1 aria-pressed:ring-primary"
            onClick={() => { edit(); setCustom(false); setDraft({ ...draft, cpu: c, memory: m }) }}>
            <strong className="block font-semibold">{label}</strong>
            <span className="text-xs text-muted-foreground">{cpuLabel(c / 1000)} · {memoryLabel(m * 2 ** 20)}</span>
            {reason && <span className="mt-1 block text-xs text-destructive">{reason}</span>}
          </button>
        })}
        <button type="button" aria-pressed={custom} onClick={() => setCustom(true)}
          className="focus-ring rounded-lg border bg-card p-3 text-left hover:bg-accent aria-pressed:border-primary aria-pressed:ring-1 aria-pressed:ring-primary">
          <strong className="block font-semibold">Custom</strong>
          <span className="text-xs text-muted-foreground">Set CPU and memory</span>
        </button>
      </div>
      {custom && <div className="grid grid-cols-2 gap-3">{field(fields[0])}{field(fields[1])}</div>}
      <p className="text-xs text-muted-foreground">Remaining project requests · {cpu == null ? "—" : cpuLabel(cpu / 1000)} · {memory == null ? "—" : memoryLabel(memory)}</p>
    </fieldset>
    <div className="grid gap-4 @lg/form:grid-cols-2">
      <div>{field(fields[3])}<p className="mt-1 text-xs text-muted-foreground">{storage != null && quotaLabel("storage", storage) + " available. "}Private storage stays allocated while stopped.</p></div>
      <details className="space-y-2">
        <summary className="cursor-pointer font-medium">Advanced settings{draft.gpu ? " · " + draft.gpu + " GPU" : ""}</summary>
        {field(fields[2])}
      </details>
    </div>
    <div role="status" className="space-y-2 rounded-lg border bg-card p-3">
      {issues.length > 0 ? <div className="text-destructive"><strong>Exceeds project quota</strong>
        <ul>{issues.map(issue => <li key={issue}>{issue}</li>)}</ul></div> :
        <>{query.isPending ? <p>Checking project quota…</p> : cpu == null || memory == null
          ? <p>Quota data is incomplete. Kubernetes checks requests on submission.</p>
          : <p className="flex items-center gap-1"><Check className="size-4" />Within known project quotas</p>}
          <Placement project={project} cpu={draft.cpu} memory={draft.memory} gpu={draft.gpu} />
        </>}
    </div>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <span className="text-xs text-muted-foreground">Private home · /project shared · /shared read-only</span>
      {!images.includes(image) && <span role="alert">Select an available image.</span>}
      <Button disabled={disabled}>{busy ? "Creating…" : "Create workspace"}</Button>
    </div>
  </form>
}
