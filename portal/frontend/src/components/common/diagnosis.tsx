import type { ReactNode } from "react"
export function Diagnosis({
  help,
  technical,
  children,
}: {
  help: string
  technical?: string
  children?: ReactNode
}) {
  return (
    <div className="min-w-0 space-y-1 text-xs">
      <p className="break-words">{help}</p>
      {children}
      {technical && (
        <details className="text-muted-foreground">
          <summary className="cursor-pointer">Technical details</summary>
          <code className="break-all">{technical}</code>
        </details>
      )}
    </div>
  )
}
