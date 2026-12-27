import { CheckCircle2, Circle, CircleX, LoaderCircle } from "lucide-react"
export type Run = { type?: string; id: string; state: string; time: string; duration: number | null }
export const active = (state: string) => ["queued", "running", "deferred", "up_for_retry"].includes(state)
export function elapsed(seconds?: number | null) {
  if (seconds == null) return ""
  const s = Math.max(0, Math.round(seconds))
  return [
    s >= 3600 ? Math.floor(s / 3600) + "h" : "",
    s >= 60 ? Math.floor((s % 3600) / 60) + "m" : "",
    s < 3600 ? (s % 60) + "s" : "",
  ]
    .filter(Boolean)
    .join(" ")
}

export function State({ state }: { state: string }) {
  const Icon =
    state === "success"
      ? CheckCircle2
      : state.includes("failed")
        ? CircleX
        : active(state)
          ? LoaderCircle
          : Circle
  return (
    <span className="inline-flex items-center gap-1.5 text-xs capitalize">
      <Icon
        className={
          "size-3.5 " +
          (state === "success"
            ? "text-success"
            : state.includes("failed")
              ? "text-destructive"
              : active(state)
                ? "motion-safe:animate-spin text-primary"
                : "text-muted-foreground")
        }
      />
      {state.replaceAll("_", " ")}
    </span>
  )
}
