import { usageTone } from "@/components/common/resource-meter"
import { cn } from "@/lib/utils"
import { percentage } from "@/lib/format-compute"

export function UsageRing({ percent, color }: { percent: number | null; color: string }) {
  return (
    <div className="relative grid size-20 shrink-0 place-items-center">
      <svg
        className="absolute inset-0 -rotate-90"
        viewBox="0 0 80 80"
        fill="none"
        strokeWidth="7"
        aria-hidden
      >
        <circle cx="40" cy="40" r="35" stroke="var(--muted)" />
        {percent !== null && (
          <circle
            cx="40"
            cy="40"
            r="35"
            pathLength="100"
            stroke={color}
            strokeDasharray={Math.min(percent, 100) + " 100"}
          />
        )}
      </svg>
      <span className={cn("text-sm font-semibold", usageTone(percent))}>{percent === null ? "—" : percentage(percent)}</span>
    </div>
  )
}
