import { useId, useState, type ReactNode } from "react"
import { SlidersHorizontal } from "lucide-react"
import { Button } from "@/components/ui/button"

export function FilterOptions({ children, count }: { children: ReactNode; count: number }) {
  const active = count > 0
  const [open, setOpen] = useState(active)
  const [hadFilters, setHadFilters] = useState(active)
  if (hadFilters !== active) {
    setHadFilters(active)
    if (active) setOpen(true)
  }
  const id = useId()
  return (
    <>
      <Button
        type="button"
        variant="outline"
        className="sm:hidden"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <SlidersHorizontal /> Filters{count > 0 && " · " + count}
      </Button>
      <div id={id} className={(open ? "flex" : "hidden") + " order-last w-full flex-wrap gap-2 sm:contents"}>
        {children}
      </div>
    </>
  )
}
