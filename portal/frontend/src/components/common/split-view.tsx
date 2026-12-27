import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { ArrowLeft, GripVertical, Maximize2, Minimize2, X } from "lucide-react"
import { sessionQuery } from "@/features/auth/api"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

type Props = {
  name: string
  selected?: string | null
  close: () => void
  children: ReactNode
  summary?: ReactNode
  detail: ReactNode
  initial?: number
}

export function SummaryItem({ label, selected, choose, children }: {
  label:string; selected:boolean; choose:()=>void; children:ReactNode
}) {
  return <button data-split-item aria-label={label} aria-pressed={selected} onClick={choose}
    className="focus-ring block w-full space-y-2 border-b px-4 py-3 text-left text-sm last:border-0 hover:bg-muted/50 focus-visible:outline-offset-[-3px] aria-pressed:bg-primary/10 aria-pressed:shadow-[inset_3px_0_var(--primary)] [overflow-wrap:anywhere]">
    {children}
  </button>
}

function readWidth(key:string, fallback:number) {
  try {
    const value = Number(localStorage.getItem(key))
    if (value >= 20 && value <= 70) return value
  } catch { /* Storage may be unavailable. */ }
  return fallback
}

export function SplitView({name,selected,close,children,summary,detail,initial=40}: Props) {
  const user = useQuery(sessionQuery).data?.user
  const key = "portal-split:" + user?.id + ":" + name
  const id = useId()
  const root = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLElement>(null)
  const [size,setSize] = useState(0)
  const [width,setWidth] = useState(()=>readWidth(key,initial))
  const [expanded,setExpanded] = useState(false)
  const open = !!selected && !!detail
  if (!open && expanded) setExpanded(false)
  const narrow = size > 0 && size < 760
  const single = narrow || expanded
  const min = Math.max(22, Math.ceil(28000 / Math.max(size,760)))
  const max = Math.min(65, Math.floor(100 - 43000 / Math.max(size,760)))
  const clamp = (value:number)=>Math.max(min, Math.min(max,Math.round(value)))
  const ratio = clamp(width)
  function resize(value:number, save=true) {
    const next = clamp(value)
    setWidth(next)
    if (user && save) try { localStorage.setItem(key,String(next)) } catch { /* Optional preference */ }
  }

  useLayoutEffect(()=>{
    const element = root.current!
    const measure = ()=>setSize(element.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return ()=>observer.disconnect()
  },[])
  useLayoutEffect(()=>{
    if (!open) return
    const active = list.current?.querySelector<HTMLElement>('[data-split-item][aria-pressed="true"]')
    if (single) {
      panel.current?.focus({preventScroll:true})
      root.current?.scrollIntoView({block:"start"})
    } else if (active) {
      if (document.activeElement === document.body) active.focus({preventScroll:true})
      active.scrollIntoView({block:"nearest"})
    }
  },[selected,open,single])
  useEffect(()=>{
    if (!open) return
    function escape(event:KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing ||
        document.querySelector('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],[data-radix-popper-content-wrapper]')) return
      if (expanded) setExpanded(false)
      else close()
    }
    window.addEventListener("keydown",escape)
    return ()=>window.removeEventListener("keydown",escape)
  },[open,expanded,close])
  function dismiss() {
    setExpanded(false)
    close()
  }
  return <div ref={root} className={cn("min-w-0 scroll-mt-16", open && "grid h-[clamp(27rem,calc(100dvh-18rem),65rem)] min-h-0 grid-rows-[minmax(0,1fr)]",
    open && single && "h-[calc(100dvh-5rem)]")}
    style={open && !single ? {gridTemplateColumns:ratio+"% 16px minmax(0,1fr)"} : undefined}>
    <div id={id} ref={list} hidden={open && single}
      className={cn("min-w-0",open && "min-h-0 overflow-y-auto overscroll-contain",
        open && summary && "rounded-xl border bg-card")}
      onKeyDown={event=>{
        if (!["ArrowUp","ArrowDown"].includes(event.key) || !(event.target instanceof HTMLElement) ||
          !event.target.matches("[data-split-item]")) return
        const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-split-item]")]
        const next = items[items.indexOf(event.target)+(event.key==="ArrowDown"?1:-1)]
        event.preventDefault()
        if (next) { next.focus({preventScroll:true}); next.click() }
      }}>
      {open && summary ? summary : children}
    </div>
    {open && !single && <div role="separator" aria-label={"Resize "+name+" list"} aria-controls={id}
      aria-orientation="vertical" aria-valuemin={min} aria-valuemax={max} aria-valuenow={ratio}
      aria-valuetext={ratio+"%"} tabIndex={0} title="Drag or use left and right arrows. Double-click to reset."
      className="focus-ring flex touch-none cursor-col-resize items-center justify-center rounded-md text-muted-foreground select-none hover:bg-primary/5 hover:text-primary"
      onPointerDown={event=>{if (event.button===0) event.currentTarget.setPointerCapture(event.pointerId)}}
      onPointerMove={event=>{
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
        const rect = root.current!.getBoundingClientRect()
        resize((event.clientX-rect.left-8)*100/rect.width,false)
      }}
      onLostPointerCapture={()=>resize(ratio)}
      onDoubleClick={()=>resize(initial)}
      onKeyDown={event=>{
        const widths:Record<string,number> = {ArrowLeft:ratio-2,ArrowRight:ratio+2,Home:min,End:max}
        if (Object.hasOwn(widths,event.key)) {event.preventDefault();resize(widths[event.key])}
      }}><GripVertical className="size-4"/></div>}
    {open && <section ref={panel} tabIndex={-1} aria-label={name+" details"}
      className="@container relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border bg-card p-4 outline-none sm:p-5">
      <div className="absolute top-2 right-2 z-10 flex gap-1">
        {!narrow && <Button size="icon" className="size-9" variant="ghost" aria-label={expanded?"Restore split view":"Maximize details"}
          onClick={()=>setExpanded(!expanded)}>{expanded?<Minimize2/>:<Maximize2/>}</Button>}
        <Button size="icon" className="size-9" variant="ghost" aria-label={narrow?"Back to list":"Close "+name.toLowerCase()} onClick={dismiss}>
          {narrow?<ArrowLeft/>:<X/>}
        </Button>
      </div>
      {detail}
    </section>}
  </div>
}
