import type { ReactNode } from "react"

export function ResourceValues({ values }: { values: Record<string, ReactNode> }) {
  return <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs @md:grid-cols-4 @xl:grid-cols-[repeat(auto-fit,minmax(6rem,1fr))]">
    {Object.entries(values).map(([name, value]) => <div key={name}>
      <dt className="text-muted-foreground">{name}</dt>
      <dd className="mt-0.5 font-medium tabular-nums">{value}</dd>
    </div>)}
  </dl>
}
