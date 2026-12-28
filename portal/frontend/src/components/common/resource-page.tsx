import { CopyButton } from "@/components/operations/copy-button"
import { ArrowLeft } from "lucide-react"
import {
  createContext,
  useContext,
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  type ReactNode,
} from "react"
import { useLocation, useNavigate, useSearchParams } from "react-router"
import { Button } from "@/components/ui/button"

const positions = new Map<string, { y: number; trigger: string | undefined }>()

// Use one history entry per resource. Tabs and environment switches stay on that entry.
export function useResourceNavigation(key: string, reset: string[], ready = true) {
  const location = useLocation()
  const navigate = useNavigate()
  const [params, set] = useSearchParams()
  const id = params.get(key)
  const origin = location.state?.resourceList
  useLayoutEffect(() => {
    if (id || !ready) return
    const saved = positions.get(location.key)
    if (!saved) return
    positions.delete(location.key)
    const target =
      saved.trigger &&
      document.querySelector<HTMLElement>('[data-resource-key="' + CSS.escape(saved.trigger) + '"]')
    if (target instanceof HTMLElement) target.focus({ preventScroll: true })
    window.scrollTo(0, saved.y)
  }, [id, ready, location.key])
  function open(value: string, fields: Record<string, string> = {}) {
    const next = new URLSearchParams(params)
    reset.forEach((k) => next.delete(k))
    next.set(key, value)
    for (const [k, v] of Object.entries(fields)) next.set(k, v)
    if (!id) {
      if (positions.size >= 30) positions.delete(positions.keys().next().value!)
      positions.set(location.key, {
        y: window.scrollY,
        trigger: (document.activeElement as HTMLElement | null)?.dataset.resourceKey ?? value,
      })
    }
    set(next, { replace: !!id, state: id ? location.state : { resourceList: location.pathname } })
  }
  function close() {
    if (origin === location.pathname) {
      void navigate(-1)
      return
    }
    const next = new URLSearchParams(params)
    for (const k of [key, ...reset]) next.delete(k)
    set(next, { replace: true })
  }
  return { id, open, close }
}

const RemovalContext = createContext(() => {})
export function useRemovalSubmitted() {
  return useContext(RemovalContext)
}

type Props = {
  removed?: boolean
  name: string
  back: string
  close: () => void
  children: ReactNode
  environment?: string
  switchTo?: (env: "dev" | "prod") => void
  actions?: ReactNode
}

export function ResourcePage({
  name,
  back,
  close,
  children,
  environment,
  switchTo,
  actions,
  removed,
}: Props) {
  const {pathname, search} = useLocation()
  const link = window.location.origin + pathname + search
  const [pending, setPending] = useState(false)
  const returning = useRef(false)
  useEffect(() => {
    if (pending && removed && !returning.current) {
      returning.current = true
      close()
    }
  }, [pending, removed, close])
  const panel = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    panel.current?.focus({ preventScroll: true })
    window.scrollTo(0, 0)
  }, [])
  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        event.isComposing ||
        document.querySelector(
          '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],[data-radix-popper-content-wrapper]',
        )
      )
        return
      close()
    }
    document.addEventListener("keydown", escape)
    return () => document.removeEventListener("keydown", escape)
  }, [close])
  return (
    <section
      ref={panel}
      tabIndex={-1}
      aria-label={name + " details"}
      className="min-w-0 space-y-4 outline-none"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" size="sm" className="mr-auto -ml-2" onClick={close}>
          <ArrowLeft />
          Back to {back}
        </Button>
        <CopyButton key={link} label="Copy link" text={link} />
        {switchTo && (
          <div role="group" aria-label="Switch environment" className="flex gap-1 rounded-lg bg-muted p-1">
            {(["dev", "prod"] as const).map((e) => (
              <Button
                key={e}
                size="sm"
                variant={environment === e ? "outline" : "ghost"}
                aria-pressed={environment === e}
                onClick={() => {
                  if (environment !== e) switchTo(e)
                }}
              >
                {e.toUpperCase()}
              </Button>
            ))}
          </div>
        )}
        {actions}
      </div>
      <div className="@container min-w-0 rounded-xl border bg-card p-4 sm:p-6">
        <RemovalContext.Provider value={() => setPending(true)}>{children}</RemovalContext.Provider>
      </div>
    </section>
  )
}
