import { useServiceBuild, BuildFields, BuildStatus } from "./service-build"
import type { KubernetesProjectDetail } from "../projects/api"
import { amount, quotaBudget } from "@/lib/quota"
import { ReadinessPath } from "./readiness-path"
import { RegistrationReview } from "./registration-review"
import { useDraftGuard } from "@/components/common/unsaved-changes"
import { RuntimeFields, runtimeRows, payload, invalid } from "@/components/common/runtime-fields"
import { postApi } from "@/lib/api"
import { ServiceExposure } from "./service-exposure"
import { ServiceResourceFields } from "./service-resource-fields"
import { bounds, toApi } from "@/lib/resource-units"
import { Choice, environments } from "@/components/common/filters"
import { useServiceChange } from "./service-operations"
import { useState } from "react"
import { Link, useSearchParams } from "react-router"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ResourcePage, useResourceNavigation } from "@/components/common/resource-page"
import { RepositoryPicker, useRepositories } from "./repository-picker"
import { ImagePicker, type ImageChoice } from "./image-picker"

const presets = [
  ["Small", "100", "128"],
  ["Medium", "500", "512"],
  ["Large", "1000", "1024"],
] as const

export type ServiceQuotas = Partial<Record<"dev" | "prod", KubernetesProjectDetail["quotas"]>>
type Props = { quotas?: ServiceQuotas; known: string[]; project: string; production: boolean; env: string }
export function RegisterService(props: Props) {
  const nav = useResourceNavigation("create", [])
  if (nav.id === "service") return <Registration {...props} close={nav.close} />
  return (
    <Button className="ml-auto" onClick={() => nav.open("service")}>
      Register service
    </Button>
  )
}

function Registration({ quotas, known, project, production, env, close }: Props & { close: () => void }) {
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
  const build = useServiceBuild(project, repository)
  const { git, setGit, source, setSource, config, built } = build
  const [selected, setImage] = useState<ImageChoice>({ digest: "" })
  const image = git
    ? config && config.image === repository && built.isSuccess && !built.isFetching
      ? built.data
      : { digest: "" }
    : selected
  const [settings, setSettings] = useState({
    port: "8000",
    cpu: "100",
    memory: "128",
    replicas: target === "prod" ? "2" : "1",
  })
  const [preset, setPreset] = useState("Small")
  const [review, setReview] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const prod = target === "prod"
  const entries = quotas?.[prod ? "prod" : "dev"]?.find((q) => q.name === "project-capacity")?.entries
  const budget = quotaBudget(entries)
  const replicas = Number(settings.replicas)
  const cpu = Number(settings.cpu) * replicas
  const memory = Number(settings.memory) * 2 ** 20 * replicas
  const capacity = [
    budget("cpu", "CPU", cpu),
    budget("limits.cpu", "CPU limit", cpu),
    budget("memory", "Memory", memory),
    budget("limits.memory", "Memory limit", memory),
    budget("pods", "Pods", replicas),
  ]
  const blocked = capacity.some((row) => row.blocked)
  const summary = (
    <section aria-label="Deployment capacity" className="rounded-lg border p-3 text-xs">
      <h3 className="font-medium">
        Total for {replicas} pod{replicas === 1 ? "" : "s"} · {amount("cpu", cpu)} ·{" "}
        {amount("memory", memory)}
      </h3>
      {blocked && (
        <p role="alert" className="mt-2 text-destructive">
          Exceeds project quota. Reduce resources or replicas, or request more quota.
        </p>
      )}
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
        {capacity
          .filter((row) => row.left != null)
          .map((row) => (
            <span key={row.key} className={row.blocked ? "font-medium text-destructive" : ""}>
              {row.label} · {amount(row.key, row.left ?? null)} available
            </span>
          ))}
        {!capacity.some((row) => row.left != null) &&
          "Quota unavailable. Check project resources before deploying."}
      </div>
    </section>
  )
  const app = project + "-" + name + "-" + target
  const save = useServiceChange({
    stay: true,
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
          ...Object.fromEntries(Object.entries(settings).map(([k, v]) => [k, Number(v)])),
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
    <ResourcePage
      name="Service registration"
      back="Deployments"
      close={() => {
        if (!save.isPending) close()
      }}
    >
      <div className="mx-auto grid max-w-3xl gap-4 text-sm [overflow-wrap:anywhere]">
        {guard.prompt}
        <h2 className="text-lg font-semibold">
          {save.data ? "Service registered" : review ? "Review registration" : "Register service"}
        </h2>
        <p className="text-muted-foreground">
          {project} · {prod ? "Production" : "Development"}
        </p>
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
            {git && (
              <p>
                Once healthy, enable automatic deployment for the dev tag in the service settings to follow
                future builds.
              </p>
            )}
            {save.data.operation_id && (
              <Button asChild className="mr-2">
                <Link
                  to={
                    "/activity?" +
                    new URLSearchParams({ resource: "deployment", operation: save.data.operation_id })
                  }
                >
                  Track registration
                </Link>
              </Button>
            )}
            <Button
              variant="outline"
              onClick={() => {
                setParams({ env: target, q: name })
              }}
            >
              View deployments
            </Button>
          </div>
        ) : review ? (
          <div className="space-y-4">
            <RegistrationReview
              app={app}
              repository={repository}
              image={image}
              source={source}
              settings={settings}
              prod={prod}
              readiness={readiness}
              rows={rows}
              exposure={exposure}
              confirmed={confirmed}
              setConfirmed={setConfirmed}
            />
            {summary}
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
                disabled={
                  blocked || save.isPending || save.isError || ((prod || exposure === "public") && !confirmed)
                }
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
              if (blocked) return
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
                    setGit(false)
                    setTarget(v)
                    setExposure("internal")
                    setSettings({ ...settings, replicas: v === "prod" ? "2" : "1" })
                    setImage({ digest: "" })
                  }}
                />
              </label>
            </div>
            {!prod && (
              <>
                <div className="flex gap-2">
                  {["Container Image", "Git Repository"].map((label, i) => (
                    <Button
                      key={label}
                      type="button"
                      aria-pressed={git === !!i}
                      variant={git === !!i ? "default" : "outline"}
                      onClick={() => {
                        guard.edit()
                        setGit(!!i)
                        setImage({ digest: "" })
                      }}
                    >
                      {label}
                    </Button>
                  ))}
                </div>
                {git && <BuildFields build={build} />}
              </>
            )}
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
            {git && <BuildStatus build={build} digest={image.digest} />}
            {!git && repository && (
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
            <fieldset className="space-y-2">
              <legend className="font-semibold">Resources per pod</legend>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {presets.map(([label, cpu, memory]) => (
                  <button
                    type="button"
                    key={label}
                    aria-pressed={preset === label}
                    className="focus-ring rounded-lg border p-2 text-left hover:bg-accent aria-pressed:border-primary aria-pressed:bg-muted"
                    onClick={() => {
                      guard.edit()
                      setPreset(label)
                      setSettings({ ...settings, cpu, memory })
                    }}
                  >
                    <span className="block font-medium">{label}</span>
                    <span className="text-xs text-muted-foreground">
                      {Number(cpu) / 1000} CPU · {memory} MiB
                    </span>
                  </button>
                ))}
                <Button
                  type="button"
                  className="h-full"
                  variant={preset === "Custom" ? "default" : "outline"}
                  aria-pressed={preset === "Custom"}
                  onClick={() => setPreset("Custom")}
                >
                  Custom
                </Button>
              </div>
            </fieldset>
            <div className="grid grid-cols-2 gap-3">
              <label>
                Container port
                <Input
                  type="number"
                  required
                  {...bounds("port", 1024, 65535)}
                  defaultValue={settings.port}
                  onChange={(e) => setSettings({ ...settings, port: String(toApi("port", e.target)) })}
                />
              </label>
              <ServiceResourceFields
                environment={target}
                preset={preset}
                values={settings}
                change={(key, value) => setSettings({ ...settings, [key]: String(value) })}
              />
            </div>
            {summary}
            <ServiceExposure
              value={exposure}
              onChange={(value) => {
                guard.edit()
                setExposure(value)
              }}
            />
            {prod ? (
              <ReadinessPath
                value={readiness}
                change={(value) => {
                  guard.edit()
                  setReadiness(value)
                }}
              />
            ) : (
              <p className="text-xs text-muted-foreground">
                Development checks TCP port {settings.port}. The FastAPI starter listens on port 8000. Use
                /health for the production HTTP check.
              </p>
            )}
            <details className="space-y-3 rounded-lg border p-3" open={(!git && !!source) || rows.length > 0}>
              <summary className="cursor-pointer font-medium">
                Git repository, variables &amp; secrets
              </summary>
              {!git && (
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
              )}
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
              {!git &&
                !catalog.query.isPending &&
                (!repository || !/^sha256:[0-9a-f]{64}$/.test(image.digest)) && (
                  <span role="status" className="text-xs text-muted-foreground">
                    {repository
                      ? "Choose an image version or enter its digest."
                      : "Select an image repository."}
                  </span>
                )}
              <Button
                type="submit"
                disabled={
                  blocked ||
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
      </div>
    </ResourcePage>
  )
}
