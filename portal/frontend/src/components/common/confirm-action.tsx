import { useRef } from "react"
import { AlertDialog } from "radix-ui"
import { Button } from "@/components/ui/button"

export function ConfirmAction({
  title,
  description,
  cancel,
  confirm,
  destructive = false,
}: {
  title: string
  description: string
  cancel: () => void
  confirm: () => void
  destructive?: boolean
}) {
  const accepted = useRef(false)
  return (
    <AlertDialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !accepted.current) cancel()
      }}
    >
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-50 bg-overlay/50" />
        <AlertDialog.Content className="fixed left-1/2 top-1/2 z-50 w-[min(26rem,90vw)] -translate-x-1/2 -translate-y-1/2 space-y-4 rounded-xl border bg-card p-6 shadow-xl">
          <AlertDialog.Title className="font-semibold">{title}</AlertDialog.Title>
          <AlertDialog.Description className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
            {description}
          </AlertDialog.Description>
          <div className="flex justify-end gap-2">
            <AlertDialog.Cancel asChild>
              <Button variant="outline">Cancel</Button>
            </AlertDialog.Cancel>
            <AlertDialog.Action asChild>
              <Button variant={destructive ? "destructive" : "default"} onClick={() => { accepted.current = true; confirm() }}>
                {title}
              </Button>
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
}
