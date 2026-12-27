import { useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { Link } from "react-router"
import { Button } from "@/components/ui/button"
import { operationStatus,operationLabels } from "./labels"
import type { Operation } from "./api"

export function Notifications({ recent }: { recent?: Operation[] }) {
  const seen = useRef<Set<string> | null>(null)
  const [items, setItems] = useState<Operation[]>([])
  useEffect(() => {
    if (!recent) return
    const previous = seen.current
    if (!previous) {
      seen.current = new Set(recent.map((op) => op.id))
      return
    }
    const added = recent.filter((op) => !previous.has(op.id))
    if (!added.length) return
    const timer = setTimeout(() => {
      added.forEach((op) => previous.add(op.id))
      if (previous.size > 300) seen.current = new Set(recent.map((op) => op.id))
      setItems((old) => [...added, ...old].slice(0, 3))
    }, 0)
    return () => clearTimeout(timer)
  }, [recent])
  useEffect(() => {
    if (!items.length) return
    const timer = setTimeout(() => setItems([]), 15000)
    return () => clearTimeout(timer)
  }, [items])
  return createPortal(
    <div aria-live="polite" className="fixed bottom-4 right-4 z-50 grid w-80 max-w-[90vw] gap-2">
      {items.map((op) => {
        const { title, target } = operationLabels(op)
        const dismiss = () => setItems((old) => old.filter((item) => item.id !== op.id))
        return (
          <div key={op.id} className="flex items-center gap-2 rounded-xl border bg-card p-3 text-sm shadow-lg">
            <Link
              className="min-w-0 flex-1 break-words hover:underline"
              onClick={dismiss}
              to={"/activity?operation=" + op.id}
            >
              <strong className={op.status === "Failed" ? "text-destructive" : "text-foreground"}>
                {operationStatus(op)}
              </strong>
              <span className="block">
                {title} · {target}
              </span>
              View activity
            </Link>
            <Button variant="ghost" aria-label="Dismiss notification" onClick={dismiss}>
              ×
            </Button>
          </div>
        )
      })}
    </div>,
    document.body,
  )
}
