import { useState } from "react"
import { Input } from "@/components/ui/input"
import type { Definition } from "./management-api"

export function ProjectIdentity({
  previous,
  projectId,
  setProjectId,
  idError,
  showName,
}: {
  previous?: Definition
  projectId: string
  setProjectId: (id: string) => void
  idError?: string
  showName: boolean
}) {
  const [touched, setTouched] = useState(false)
  return (
    <>
      {!previous && (
        <div className="min-w-0 space-y-1">
          <label htmlFor="project-id">Project ID</label>
          <Input
            id="project-id"
            name="id"
            placeholder="project-c"
            required
            autoCapitalize="none"
            spellCheck={false}
            autoComplete="off"
            value={projectId}
            aria-describedby="id-feedback"
            aria-invalid={!!idError && touched}
            onBlur={() => setTouched(true)}
            onPaste={(e) => {
              const text = e.clipboardData.getData("text")
              if (/[\n\r]/.test(text)) {
                e.preventDefault()
                setTouched(true)
                setProjectId(text.replace(/[\n\r]/g, " "))
              }
            }}
            onChange={(e) => {
              setTouched(true)
              setProjectId(e.target.value)
            }}
          />
          <p
            id="id-feedback"
            aria-live="polite"
            className={touched && idError ? "text-xs text-destructive" : "text-xs text-muted-foreground"}
          >
            {touched && idError ? idError : "Permanent ID · project- + lowercase letters, digits or hyphens"}
          </p>
        </div>
      )}
      {showName && (
        <label>
          Display name
          <Input name="name" defaultValue={previous?.name} required pattern=".*\S.*" maxLength={80} />
        </label>
      )}
      {showName && (
        <label className="sm:col-span-2">
          Description (optional)
          <Input
            name="description"
            defaultValue={previous?.description}
            placeholder="What is this project for?"
            maxLength={300}
          />
        </label>
      )}
    </>
  )
}
