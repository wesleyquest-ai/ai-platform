import { useSearchParams } from "react-router"
import { Sheet, SheetContent, SheetTitle, SheetDescription } from "@/components/ui/sheet"
import { OperationPanel } from "./operation-panel"

export function OperationSheet({ service = false }: { service?: boolean }) {
  const [params, setParams] = useSearchParams()
  const id = params.get("operation")
  return (
    <Sheet
      open={!!id}
      onOpenChange={(open) => {
        if (!open) {
          const next = new URLSearchParams(params)
          next.delete("operation")
          setParams(next, { replace: true })
        }
      }}
    >
      <SheetContent className="w-full gap-0 overflow-hidden p-4 sm:p-5 md:max-w-xl sm:max-w-full">
        <SheetTitle className="sr-only">Operation details</SheetTitle>
        <SheetDescription className="sr-only">Overview, logs, resources and details</SheetDescription>
        {id && <OperationPanel service={service} key={id} id={id} />}
      </SheetContent>
    </Sheet>
  )
}
