import { Input } from "@/components/ui/input"

export function ReadinessPath({ value, change }: { value: string; change: (path: string) => void }) {
  return (
    <div className="space-y-1">
      <label className="flex flex-wrap items-center justify-between gap-2">
        HTTP readiness path
        <Input
          className="w-44"
          required
          maxLength={128}
          pattern={String.raw`/[A-Za-z0-9\/_.\-]*`}
          title="Start with / and use letters, numbers, slashes, dots, underscores or hyphens."
          value={value}
          onChange={(event) => change(event.target.value)}
        />
      </label>
      <p className="text-xs text-muted-foreground">
        Choose a path that returns HTTP 200 without authentication. The FastAPI starter uses{" "}
        <button type="button" className="text-primary underline" onClick={() => change("/health")}>
          /health
        </button>
        .
      </p>
    </div>
  )
}
