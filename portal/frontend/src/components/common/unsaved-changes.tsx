import { useEffect, useRef, useState } from "react"
import { useBlocker } from "react-router"
import { ConfirmAction } from "./confirm-action"

function DraftPrompt({ saved, leave, cancel, discard }: {
  saved: () => boolean; leave?: () => void; cancel: () => void; discard: () => void
}) {
  const blocker = useBlocker(() => !saved())
  useEffect(() => {
    function warn(event: BeforeUnloadEvent) {
      if (saved()) return
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [saved])
  if (!leave && blocker.state !== "blocked") return null
  return <ConfirmAction destructive title="Discard changes"
    description="Leaving this form will discard your unsaved changes."
    cancel={() => { blocker.reset?.(); cancel() }}
    confirm={() => {
      discard()
      if (blocker.state === "blocked") blocker.proceed()
      else leave?.()
    }}/>
}

// Only track that an edit happened. Never persist form values or secrets.
export function useDraftGuard() {
  const [dirty, setDirty] = useState(false)
  const [leave, setLeave] = useState<() => void>()
  const saved = useRef(false)
  function finish() {
    saved.current = true
    setDirty(false)
    setLeave(undefined)
  }
  return {
    edit() { saved.current = false; setDirty(true) },
    finish,
    request(action: () => void) {
      if (dirty) setLeave(() => action)
      else action()
    },
    prompt: dirty && <DraftPrompt saved={() => saved.current} leave={leave}
      cancel={()=>setLeave(undefined)} discard={finish}/>,
  }
}
