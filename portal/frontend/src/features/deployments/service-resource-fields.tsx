import { bounds, scale, toApi } from "@/lib/resource-units"
import { Input } from "@/components/ui/input"
export const fields = [
  ["cpu", "CPU per pod (cores)", 1, 100000],
  ["memory", "Memory per pod (GiB)", 16, 1048576],
  ["replicas", "Replicas", 1, 100],
] as const

export function ServiceResourceFields({
  values,
  change,
  environment,
  preset,
}: {
  values: Record<(typeof fields)[number][0], string | number>
  change: (key: (typeof fields)[number][0], value: number) => void
  environment?: string
  preset?: string
}) {
  return (
    <>
      {fields
        .filter(([key]) => !preset || preset === "Custom" || key === "replicas")
        .map(([key, label, min, max]) => (
          <label key={key} className={environment ? undefined : "flex items-center justify-between gap-3"}>
            {label}
            <Input
              className={environment ? undefined : "w-32"}
              type="number"
              required
              {...bounds(key, min, max)}
              key={key === "replicas" ? environment : key}
              defaultValue={Number(values[key]) / scale(key)}
              onChange={(e) => change(key, toApi(key, e.target))}
            />
          </label>
        ))}
    </>
  )
}
