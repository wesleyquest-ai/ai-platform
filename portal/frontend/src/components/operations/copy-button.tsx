import { Check, Copy } from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
export function CopyButton({ text, label }: { text: string; label: string }) {
  const [state, setState] = useState("")
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text)
          setState("Copied")
        } catch {
          setState("Select text to copy")
        }
      }}
    >
      {state === "Copied" ? <Check /> : <Copy />}
      {state || label}
    </Button>
  )
}
