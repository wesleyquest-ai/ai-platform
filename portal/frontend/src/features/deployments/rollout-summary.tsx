import { RelativeTime } from "@/components/common/refresh"
import { failed, type DeploymentDetailData } from "./api"
import { modeName } from "./service-exposure"

export function RolloutSummary({ row, openAccess }: { row: DeploymentDetailData; openAccess: () => void }) {
  const live = row.rollout
  return (
    <>
      {live &&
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
    </>
  )
}
