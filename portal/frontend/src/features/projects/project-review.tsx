import {storageLabel} from "@/lib/format-compute"
import { ResourceValues } from "@/components/common/resource-values"
import { toInputs } from "./quota-input"
import type { Definition } from "./management-api"

export function ProjectReview({ project }: { project: Definition }) {
  return <>
    <h2 className="font-semibold">Review project</h2>
    <div className="break-words">
      <strong>{project.name}</strong> · {project.id}
      {project.description && <p className="text-muted-foreground">{project.description}</p>}
    </div>
    {(["development", "production"] as const).map(env => {
      const quota = project[env]
      if (!quota) return null
      const storage = env === "development" ? project.storageQuota : project.production?.storageQuota
      const q = toInputs(quota)
      return <section key={env} className="@container space-y-2 rounded-md bg-muted/40 p-3">
        <h3 className="font-medium"><span className="capitalize">{env}</span> · Requests / limits</h3>
        <ResourceValues values={{
          "CPU (cores)": q.cpuRequestMillis + " / " + q.cpuLimitMillis,
          "Memory (GiB)": q.memoryRequestMiB + " / " + q.memoryLimitMiB,
          "Max Pods": q.pods,
          Storage: storage ? storageLabel(storage.requestsGi*2**30) + " · " + storage.claims + " PVCs" : "No quota",
        }}/>
      </section>
    })}
  </>
}
