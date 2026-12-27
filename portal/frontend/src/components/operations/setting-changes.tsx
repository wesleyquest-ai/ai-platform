const labels = {
  image: "Image",
  gpu: "GPU",
  digest: "Image",
  repository: "Repository",
  cpu: "CPU",
  memory: "Memory",
  replicas: "Replicas",
  port: "Port",
  exposure: "Access",
}
function format(key: string, value: string | number) {
  if (key === "cpu") return Number(value) / 1000 + (Number(value) === 1000 ? " core" : " cores")
  if (key === "memory") return Number(value) / 1024 + " GiB"
  if (key === "digest")
    return String(value)
      .replace(/^sha256:/, "")
      .slice(0, 12)
  return String(value)
}

export function SettingChanges({
  target,
  onlyDiff = false,
}: {
  target: Record<string, string | number>
  onlyDiff?: boolean
}) {
  return (
    <div className="space-y-1 text-xs empty:hidden">
      {Object.entries(labels).map(([key, label]) => {
        const value = target[key]
        const before = target[key === "digest" ? "previous" : "before_" + key]
        if ((onlyDiff && before == null) || value == null || value === before) return null
        return (
          <p key={key} className="break-all tabular-nums" title={String(value)}>
            {label} · {before != null && format(key, before) + " → "}
            {format(key, value)}
          </p>
        )
      })}
    </div>
  )
}
