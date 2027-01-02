import { cpuLabel, memoryLabel } from "@/lib/format-compute"
import { RuntimeReview, type runtimeRows } from "@/components/common/runtime-fields"
import { modeName } from "./service-exposure"
import type { ImageChoice } from "./image-picker"

export function RegistrationReview({
  app,
  repository,
  image,
  source,
  settings,
  prod,
  readiness,
  rows,
  exposure,
  confirmed,
  setConfirmed,
}: {
  app: string
  repository: string
  image: ImageChoice
  source: string
  settings: { cpu: string; memory: string; port: string; replicas: string }
  prod: boolean
  readiness: string
  rows: ReturnType<typeof runtimeRows>
  exposure: string
  confirmed: boolean
  setConfirmed: (confirmed: boolean) => void
}) {
  return (
    <>
      <h3 className="font-semibold">{app}</h3>
      <p>
        {repository}
        {image.tag ? " · " + image.tag : ""}
      </p>
      <code className="block">{image.digest}</code>
      <p className="text-xs text-muted-foreground">
        {image.tag
          ? "Tag resolved. Registration checks that it still points to this digest."
          : "Registration checks the supplied digest against the registry."}
      </p>
      {source && <p>{source}</p>}
      <p>
        ClusterIP · TCP {settings.port} · {settings.replicas} pod(s)
      </p>
      <p>
        {cpuLabel(Number(settings.cpu) / 1000)} · {memoryLabel(Number(settings.memory) * 2 ** 20)} per pod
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
          {exposure === "public" ? "Allow unauthenticated external access" : "Register in production"} · {app}
          . {prod ? "The first deployment requires a separate action." : "Development deploys automatically."}
        </label>
      ) : (
        <p>Development deploys automatically. Use Promote to add production later.</p>
      )}
    </>
  )
}
