import { useDraftGuard } from "@/components/common/unsaved-changes"
import { activityKey } from "@/components/operations/api"
import { useState, type FormEvent } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useQueryClient } from "@tanstack/react-query"
import { Card, CardTitle } from "@/components/ui/card"
import { postApi } from "@/lib/api"
import { base, catalog, type Config } from "./registry-api"
const labelStyle = "grid min-w-0 gap-2 text-sm font-medium"
const hint = "text-sm text-muted-foreground"

export function RegistryForm({
  config,
  name,
  close,
}: {
  config: Config
  name: string
  close: (message?: string) => void
}) {
  const client = useQueryClient()
  const guard = useDraftGuard()
  const profile = config.profiles[name]
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [result, setResult] = useState("")
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const test = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "test"
    const fields = new FormData(form)
    const body = { ...Object.fromEntries(fields), default: fields.has("default"), revision: config.revision }
    setBusy(true)
    setError("")
    setResult("")
    try {
      const response = await postApi(base + (test ? "/test" : "/save"), body, "Registry check failed.")
      if (test) {
        const { digest } = await response.json()
        setResult("Manifest verified · " + digest)
      } else {
        guard.finish()
        form.reset()
        void client.invalidateQueries({ queryKey: activityKey })
        await client.invalidateQueries({ queryKey: catalog.queryKey })
        close("Registry saved. Automatic environments update on the next sync.")
      }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card className="p-5">
      <CardTitle>{name ? "Edit " + name : "New registry"}</CardTitle>
      {guard.prompt}
      <form
        onSubmit={submit}
        autoComplete="off"
        onChange={() => {
          guard.edit()
          setResult("")
        }}
      >
        <fieldset disabled={busy} className="grid gap-4 md:grid-cols-2">
          <label className={labelStyle}>
            Registry ID
            <Input
              name="name"
              defaultValue={name}
              readOnly={!!name}
              required
              pattern="[a-z][a-z0-9\-]{0,39}"
              placeholder="team-images"
            />
          </label>
          <label className={labelStyle}>
            Registry host
            <Input name="host" defaultValue={profile?.host} required placeholder="registry.example.org" />
          </label>
          <label className={labelStyle}>
            Repository scope
            <Input name="path" defaultValue={profile?.path} required placeholder="team/" />
          </label>
          <label className={labelStyle}>
            Test repository
            <Input name="repository" defaultValue={profile?.repository} required placeholder="team/api" />
          </label>
          <p className={hint + " md:col-span-2"}>
            Use a path like team/api for one image or team/ for all repositories under it. Use {"{project}"}{" "}
            for the project ID. Test with an existing tagged repository.
          </p>
          <label className={labelStyle + " md:col-span-2"}>
            Token URL (optional)
            <Input
              name="realm"
              type="url"
              defaultValue={profile?.realm}
              placeholder="https://gitlab.example.org/jwt/auth"
            />
          </label>
          <p className={hint + " md:col-span-2"}>
            Only enter a trusted token endpoint for a separate authentication server. It will receive these
            credentials.
          </p>
          <label className={labelStyle}>
            Username
            <Input name="username" required={!profile} />
          </label>
          <label className={labelStyle}>
            Pull token
            <Input name="token" type="password" autoComplete="new-password" required={!profile} />
          </label>
          {profile && (
            <p className={hint + " md:col-span-2"}>
              Leave both blank to keep credentials. Changing either endpoint requires a new login. Changes
              affect every project using this registry.
            </p>
          )}
          <label className="flex items-center gap-2 text-sm md:col-span-2">
            <input type="checkbox" name="default" defaultChecked={!!name && config.default === name} />
            Use as default for projects without a specific rule
          </label>
          {error && (
            <p role="alert" className="text-sm text-destructive md:col-span-2">
              {error}
            </p>
          )}
          {result && (
            <p role="status" className="break-all text-sm md:col-span-2">
              {result}
            </p>
          )}
          <div className="flex flex-wrap gap-2 md:col-span-2">
            <Button type="submit" variant="outline" value="test">
              Test connection
            </Button>
            <Button type="submit" value="save">
              {busy ? "Checking…" : "Verify and save"}
            </Button>
            <Button type="button" variant="ghost" onClick={() => guard.request(() => close())}>
              Cancel
            </Button>
          </div>
        </fieldset>
      </form>
    </Card>
  )
}
