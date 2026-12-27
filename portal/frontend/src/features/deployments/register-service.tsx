import { useDraftGuard } from "@/components/common/unsaved-changes"
import { RuntimeFields, runtimeRows, payload, invalid, RuntimeReview } from "@/components/common/runtime-fields"
import { postApi } from "@/lib/api"
import { ServiceExposure, modeName } from "./service-exposure"
import { bounds, scale, toApi } from "@/lib/resource-units"
import { Choice, environments } from "@/components/common/filters"
import { useServiceChange } from "./service-operations"
import { useState } from "react"
import { useSearchParams } from "react-router"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet"
import { RepositoryPicker, useRepositories } from "./repository-picker"
import { ImagePicker, type ImageChoice } from "./image-picker"

type Props = { known: string[]; project: string; production: boolean; env: string }
export function RegisterService(props: Props) {
  const [params, setParams] = useSearchParams()
  const open = params.get("create") === "service"
  function setOpen(value: boolean) {
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous)
        if (value) next.set("create", "service")
        else next.delete("create")
        return next
      },
      { replace: true },
    )
  }
  return (
    <>
      <Button className="ml-auto" onClick={() => setOpen(true)}>
        Register service
      </Button>
      {open && <Registration {...props} close={() => setOpen(false)} />}
    </>
  )
}

function Registration({ known, project, production, env, close }: Props & { close: () => void }) {
  const guard = useDraftGuard()
  const [, setParams] = useSearchParams()
  const [target, setTarget] = useState(env === "prod" && production ? "prod" : "dev")
  const [exposure, setExposure] = useState("internal")
  const [name, setName] = useState("")
  const catalog = useRepositories(project, target)
  const [selection, setSelection] = useState({ repo: "", browse: false })
  const repository = catalog.exact ? catalog.scope : selection.repo
  const [readiness, setReadiness] = useState("/")
  const [rows, setRows] = useState(() => runtimeRows())
  const [source, setSource] = useState("")
  const [image, setImage] = useState<ImageChoice>({ digest: "" })
  const [settings, setSettings] = useState({
    port: "8000",
    cpu: "100",
    memory: "128",
    replicas: target === "prod" ? "2" : "1",
  })
  const [review, setReview] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const prod = target === "prod"
  const app = project + "-" + name + "-" + target
  const resources = [
    ["port", "Container port", 1024, 65535],
    ["cpu", "CPU per pod (cores)", 1, 100000],
    ["memory", "Memory per pod (GiB)", 16, 1048576],
    ["replicas", "Replicas", 1, 100],
  ] as const
  const save = useServiceChange({
    mutationFn: async () => {
      const response = await postApi(
        "/projects/" + project + "/services/" + target,
        {
          runtime: payload(rows),
          name,
          repository,
          source: source || null,
          ...image,
          readiness_path: prod ? readiness : "/",
          ...Object.fromEntries(resources.map(([k]) => [k, Number(settings[k])])),
          exposure,
          confirmation: prod || exposure === "public" ? app : "",
        },
        "Check the service details and repository URL.",
      )
      return response.json() as Promise<{ operation_id: string; revision: string; application: string }>
    },
    onSuccess: () => {
      guard.finish()
      setRows([])
    },
  })
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open && !save.isPending) close()
      }}
    >
      <SheetContent
        className="w-full gap-5 overflow-y-auto p-6 text-sm sm:max-w-xl [overflow-wrap:anywhere]"
        showCloseButton={!save.isPending}
      >
        {guard.prompt}
        <SheetTitle>
          {save.data ? "Service registered" : review ? "Review registration" : "Register service"}
        </SheetTitle>
        <SheetDescription>
          {project} · {prod ? "Production" : "Development"}
        </SheetDescription>
        {save.data ? (
          <div className="space-y-4">
            <p>
              {save.data.application} · GitOps {save.data.revision.slice(0, 8)}
            </p>
            <p>
              Argo CD will pick up the registration.{" "}
              {prod
                ? "Once the service appears, open Deploy and review the first deployment."
                : "Development deploys automatically."}
            </p>
            <Button
              onClick={() => {
                setParams({ env: target })
              }}
            >
              View deployments
            </Button>
          </div>
        ) : review ? (
          <div className="space-y-4">
            <h3 className="font-semibold">{app}</h3>
            <p>
              {repository}
              {image.tag ? " · " + image.tag : ""}
            </p>
            <code className="block">{image.digest}</code>
            {source && <p>{source}</p>}
            <p>
              ClusterIP · TCP {settings.port} · {settings.replicas} pod(s)
            </p>
            <p>
              {Number(settings.cpu) / 1000} cores · {Number(settings.memory) / 1024} GiB per pod
            </p>
            {prod && <p>HTTP readiness · {readiness} · Allow one temporary pod for updates.</p>}
            <RuntimeReview rows={rows} />
            <p>Service access · {modeName(exposure)}</p>
            {prod || exposure === "public" ? (
              <label className="flex items-start gap-2 rounded-md border border-warning p-3">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                  className="mt-1"
                />
                {exposure === "public" ? "Allow unauthenticated external access" : "Register in production"} ·{" "}
                {app}.{" "}
                {prod ? "The first deployment requires a separate action." : "Development deploys automatically."}
              </label>
            ) : (
              <p>Development deploys automatically. Use Promote to add production later.</p>
            )}
            {save.error && (
              <p className="text-destructive" role="alert">
                {save.error.message}
              </p>
            )}
            <div className="flex gap-2">
              <Button
                variant="outline"
                disabled={save.isPending}
                onClick={() => {
                  setReview(false)
                  save.reset()
                }}
              >
                Back
              </Button>
              <Button
                disabled={save.isPending || save.isError || ((prod || exposure === "public") && !confirmed)}
                onClick={() => save.mutate()}
              >
                {save.isPending ? "Registering…" : prod ? "Register service" : "Register and deploy"}
              </Button>
            </div>
          </div>
        ) : (
          <form
            onChangeCapture={guard.edit}
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault()
              setConfirmed(false)
              setReview(true)
            }}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <label>
                Service name
                <Input
                  required
                  maxLength={Math.min(48, 63 - project.length - target.length - 2)}
                  pattern="[a-z]([a-z0-9\-]*[a-z0-9])?"
                  placeholder="demo-api"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <label>
                Environment
                <Choice
                  label="Environment"
                  className="w-full"
                  options={production ? environments : environments.slice(0, 1)}
                  value={target}
                  onChange={(v) => {
                    guard.edit()
                    setRows([])
                    setSelection({ repo: "", browse: false })
                    setTarget(v)
                    setExposure("internal")
                    setSettings({ ...settings, replicas: v === "prod" ? "2" : "1" })
                    setImage({ digest: "" })
                  }}
                />
              </label>
            </div>
            <RepositoryPicker
              catalog={catalog}
              known={known}
              value={repository}
              select={(repo, browse) => {
                guard.edit()
                setSelection({ repo, browse })
                setImage({ digest: "" })
              }}
            />
            {repository && (
              <ImagePicker
                key={target + ":" + repository + ":" + selection.browse}
                project={project}
                env={target}
                repository={repository}
                autoBrowse={catalog.exact || selection.browse}
                value={image}
                select={(value) => {
                  guard.edit()
                  setImage(value)
                }}
              />
            )}
            <h3 className="font-semibold">Resources and replicas</h3>
            <div className="grid grid-cols-2 gap-3">
              {resources.map(([k, label, min, max]) => (
                <label key={k}>
                  {label}
                  <Input
                    type="number"
                    {...bounds(k, min, max)}
                    required
                    key={k === "replicas" ? target : k}
                    defaultValue={Number(settings[k]) / scale(k)}
                    onChange={(e) => setSettings({ ...settings, [k]: String(toApi(k, e.target)) })}
                  />
                </label>
              ))}
            </div>
            <ServiceExposure
              value={exposure}
              onChange={(value) => {
                guard.edit()
                setExposure(value)
              }}
            />
            {prod && (
              <label className="block">
                HTTP readiness path
                <Input maxLength={128} required value={readiness} onChange={(e) => setReadiness(e.target.value)} />
              </label>
            )}
            <details className="space-y-3 rounded-lg border p-3" open={!!source || rows.length > 0}>
              <summary className="cursor-pointer font-medium">Git repository, variables &amp; secrets</summary>
              <label className="block">
                Git repository · optional
                <Input
                  type="url"
                  pattern="https://.+"
                  value={source}
                  onChange={(e) => setSource(e.target.value)}
                  placeholder="https://git.example.org/team/app"
                />
              </label>
              <RuntimeFields
                rows={rows}
                change={(value) => {
                  guard.edit()
                  setRows(value)
                }}
              />
            </details>
            <p className="text-xs text-muted-foreground">
              Requests equal limits. Use an image that runs as UID 10001 with a read-only root filesystem.
            </p>
            <div className="sticky bottom-0 flex flex-wrap items-center gap-3 border-t bg-background py-3">
              {!catalog.query.isPending && (!repository || !/^sha256:[0-9a-f]{64}$/.test(image.digest)) && (
                <span role="status" className="text-xs text-muted-foreground">
                  {repository ? "Choose an image version or enter its digest." : "Select an image repository."}
                </span>
              )}
              <Button
                type="submit"
                disabled={
                  !repository ||
                  catalog.query.isPending ||
                  !!invalid(rows) ||
                  !/^sha256:[0-9a-f]{64}$/.test(image.digest) ||
                  app.length > 63
                }
              >
                Review registration
              </Button>
            </div>
          </form>
        )}
      </SheetContent>
    </Sheet>
  )
}
