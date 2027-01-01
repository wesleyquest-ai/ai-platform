import { fields } from "./service-resource-fields"
import { RuntimeReview, type runtimeRows } from "@/components/common/runtime-fields"
import { scale } from "@/lib/resource-units"
import { modeName } from "./service-exposure"
import type { Plan } from "./service-settings"

export function ServiceChangeSummary({
  plan,
  draft,
  rows,
  exposure,
  prod,
  readiness,
}: {
  plan: Plan
  draft: Plan["resources"]
  rows: ReturnType<typeof runtimeRows>
  exposure: string
  prod: boolean
  readiness: string
}) {
  return (
    <>
      {fields
        .filter(([key]) => plan.resources[key] !== draft[key])
        .map(([key, label]) => (
          <div key={key} className="flex justify-between border-b pb-2">
            <span>{label}</span>
            <span>
              {plan.resources[key] / scale(key)} → {draft[key] / scale(key)}
            </span>
          </div>
        ))}
      <RuntimeReview rows={rows} before={plan.runtime} />
      {plan.exposure !== exposure && (
        <p>
          Service access · {modeName(plan.exposure)} → {modeName(exposure)}
        </p>
      )}
      {prod && (
        <p>
          HTTP readiness · {plan.readiness_path ?? "TCP"} → {readiness}. One temporary pod is required.
        </p>
      )}
      <p>
        Requests and limits will match. Changing variables, secrets, CPU or memory restarts pods. A single
        replica may cause downtime.
      </p>
    </>
  )
}
