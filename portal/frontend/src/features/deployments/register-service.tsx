import { cpuLabel, memoryLabel } from "@/lib/format-compute"
import { useDraftGuard } from "@/components/common/unsaved-changes"
import {
  RuntimeFields,
  runtimeRows,
  payload,
  invalid,
  RuntimeReview,
} from "@/components/common/runtime-fields"
import { useQuery } from "@tanstack/react-query"
import { buildConfig } from "./service-ci"
import { apiQuery, postApi } from "@/lib/api"
import { ServiceExposure, modeName } from "./service-exposure"
import { ServiceResourceFields } from "./service-resource-fields"
import { bounds, toApi } from "@/lib/resource-units"
import { Choice, environments } from "@/components/common/filters"
import { useServiceChange } from "./service-operations"
import { useState } from "react"
import { useSearchParams } from "react-router"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ResourcePage, useResourceNavigation } from "@/components/common/resource-page"
import { RepositoryPicker, useRepositories } from "./repository-picker"
import { ImagePicker, type ImageChoice } from "./image-picker"

type Props = { known: string[]; project: string; production: boolean; env: string }
export function RegisterService(props: Props) {
  const nav = useResourceNavigation("create", [])
  if (nav.id === "service") return <Registration {...props} close={nav.close} />
  return (
    <Button className="ml-auto" onClick={() => nav.open("service")}>
      Register service
    </Button>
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
  const [git, setGit] = useState(false)
  const [branch, setBranch] = useState("main")
  const [context, setContext] = useState(".")
  const [file, setFile] = useState("Dockerfile")
  const config = git && buildConfig(source, context, file, branch, repository)
  const built = useQuery({
    ...apiQuery<ImageChoice>(
      "/projects/" + project + "/services/dev/development-image?repository=" + encodeURIComponent(repository),
      ["service-build", project, repository, source, branch, context, file],
    ),
    enabled: false,
    retry: false,
    gcTime: 0,
  })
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
  const [review, setReview] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const prod = target === "prod"
  const app = project + "-" + name + "-" + target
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
              {cpuLabel(Number(settings.cpu) / 1000)} · {memoryLabel(Number(settings.memory) * 2 ** 20)} per
              pod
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
                {prod
                  ? "The first deployment requires a separate action."
                  : "Development deploys automatically."}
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
                {git && (
                  <div className="grid gap-3 rounded-lg border p-3">
                    <label>
                      GitHub or GitLab repository
                      <Input
                        required
                        type="url"
                        value={source}
                        placeholder="https://github.com/team/app"
                        onChange={(e) => setSource(e.target.value.trim())}
                      />
                    </label>
                    <div className="grid gap-2 sm:grid-cols-3">
                      <label>
                        Branch
                        <Input required value={branch} onChange={(e) => setBranch(e.target.value)} />
                      </label>
                      <label>
                        Build context
                        <Input required value={context} onChange={(e) => setContext(e.target.value)} />
                      </label>
                      <label>
                        Dockerfile in context
                        <Input required value={file} onChange={(e) => setFile(e.target.value)} />
                      </label>
                    </div>
                    <p>
                      Use a protected branch. CI builds and runs tests/check.sh when present. The first
                      deployment requires a published dev tag.
                    </p>
                    {config && (
                      <p>
                        Image repository · <code>{config.image}</code>
                      </p>
                    )}
                  </div>
                )}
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
            {git &&
              (!config || config.image !== repository ? (
                <p role="status">
                  Check the source, relative paths and project registry. Use GHCR for GitHub or the GitLab
                  project registry.
                </p>
              ) : (
                <div className="grid gap-2 rounded-lg border p-3">
                  <p>
                    Commit{" "}
                    <a
                      className="underline"
                      download={config.filename}
                      href={"data:text/plain;charset=utf-8," + encodeURIComponent(config.yaml)}
                    >
                      {config.location}
                    </a>{" "}
                    to {branch}.
                    {config.logs.endsWith("/pipelines") &&
                      " Include it from .gitlab-ci.yml on a trusted Docker runner."}
                  </p>
                  <a className="underline" target="_blank" rel="noreferrer" href={config.logs}>
                    View build logs
                  </a>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={built.isFetching}
                    onClick={() => void built.refetch()}
                  >
                    Check published dev image
                  </Button>
                  {built.error && <p role="alert">{built.error.message}</p>}
                  {image.digest && <code className="break-all">{image.digest}</code>}
                </div>
              ))}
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
            <h3 className="font-semibold">Resources and replicas</h3>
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
                values={settings}
                change={(key, value) => setSettings({ ...settings, [key]: String(value) })}
              />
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
                <Input
                  maxLength={128}
                  required
                  value={readiness}
                  onChange={(e) => setReadiness(e.target.value)}
                />
              </label>
            )}
            <details className="space-y-3 rounded-lg border p-3" open={!!source || rows.length > 0}>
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
