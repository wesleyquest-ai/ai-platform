import { RelativeTime } from "@/components/common/refresh"
import { failed, type Release, type DeploymentDetailData } from "./api"
import { imageVersion } from "./release-status"
import { modeName } from "./service-exposure"

const stages = {
  observing: "Waiting for Kubernetes to observe the change",
  updating: "Updating pods",
  replacing: "Previous pods are still present. Ready counts may include them.",
  starting: "Waiting for new pods to become available",
  stalled: "Rollout stalled. Check pod events and readiness settings.",
  scaled_down: "Scaled down",
  available: "Available",
}

function Comparison({ dev, prod }: { dev: Release; prod: Release }) {
  const fields = (r: Release) => ({
    Image: r.images.length === 1 ? r.images[0] : undefined,
    Replicas: r.desired,
    "CPU request": r.pod_settings?.cpu,
    "Memory request": r.pod_settings?.memory,
    "HTTP port": r.pod_settings?.port,
    Access: r.exposure && modeName(r.exposure),
  })
  const a = fields(dev)
  const b = fields(prod)
  return (
    <table className="w-full table-fixed text-left text-xs">
      <caption className="mb-2 text-left text-sm font-medium">Environment comparison</caption>
      <thead>
        <tr>
          <th>Setting</th>
          <th>Dev</th>
          <th>Prod</th>
        </tr>
      </thead>
      <tbody>
        {(Object.keys(a) as (keyof typeof a)[]).map((key) => {
          const values = [a[key], b[key]]
          if (values.every((v) => v == null)) return null
          const different = values.every((v) => v != null) && a[key] !== b[key]
          return (
            <tr className="border-t" key={key}>
              <th scope="row" className="py-2 pr-1 font-normal text-muted-foreground">
                {key}
                {different && <span className="sr-only"> differs</span>}
              </th>
              {values.map((v, i) => (
                <td
                  key={i}
                  title={String(v ?? "Unavailable")}
                  className={different ? "bg-muted px-1 font-semibold" : "px-1"}
                >
                  {key === "Image" && typeof v === "string" ? imageVersion(v) : (v ?? "—")}
                </td>
              ))}
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

export function RolloutSummary({
  row,
  counterpart,
  openAccess,
}: {
  row: DeploymentDetailData
  counterpart?: Release
  openAccess: () => void
}) {
  const live = row.rollout
  return (
    <>
      {row.stage && row.stage !== "available" && (
        <p role="status" className="text-sm">
          {stages[row.stage]}
        </p>
      )}
      {live &&
      (!row.stage || row.stage === "available") &&
      row.desired != null &&
      row.ready === row.desired &&
      live.updated === row.desired &&
      live.available === row.desired ? (
        <p className="rounded-lg border px-4 py-3 font-medium tabular-nums">
          {row.ready}/{row.desired} ready
        </p>
      ) : live ? (
        <div className="grid grid-cols-3 gap-2 rounded-lg border p-3">
          {[
            ["Ready", row.ready],
            ["Updated", live.updated],
            ["Available", live.available],
          ].map(([label, value]) => (
            <div key={label} className="text-xs text-muted-foreground">
              {label}
              {row.desired != null && row.desired > 0 && typeof value === "number" && (
                <progress
                  aria-label={String(label)}
                  className="mt-2 block h-1 w-full accent-primary"
                  max={row.desired}
                  value={Math.min(value, row.desired)}
                />
              )}
              <div className="mt-1 tabular-nums">
                <strong className="text-lg text-foreground">{value ?? "—"}</strong> / {row.desired ?? "—"}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-muted-foreground">No matching Deployment reported.</p>
      )}
      <dl className="divide-y [&>div]:flex [&>div]:flex-wrap [&>div]:justify-between [&>div]:gap-2 [&>div]:py-2.5 [&_dt]:text-muted-foreground">
        {(failed(row) || row.sync !== "Synced") && (
          <div>
            <dt>Service health</dt>
            <dd>{row.health}</dd>
          </div>
        )}
        <div>
          <dt>GitOps sync</dt>
          <dd>
            {row.sync}
            {row.operation && (
              <span className={failed(row) ? "text-destructive" : ""}> · {row.operation}</span>
            )}
          </dd>
        </div>
        {row.history[0]?.deployed && (
          <div>
            <dt>Deployed</dt>
            <dd>
              <RelativeTime time={Date.parse(row.history[0].deployed)} />
            </dd>
          </div>
        )}
        <div>
          <dt>Access</dt>
          <dd>
            <button className="text-primary underline" onClick={openAccess}>
              {row.exposure ? modeName(row.exposure) : "View access"}
            </button>
          </dd>
        </div>
      </dl>
      {counterpart && row.managed && counterpart.managed && (
        <Comparison
          dev={row.environment === "dev" ? row : counterpart}
          prod={row.environment === "prod" ? row : counterpart}
        />
      )}
    </>
  )
}
