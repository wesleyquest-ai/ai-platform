import { RegistryImages } from "./registry-images"
import {ResourcePage,useResourceNavigation} from "@/components/common/resource-page"
import {useDraftGuard} from "@/components/common/unsaved-changes"
import {activityKey} from "@/components/operations/api"
import { useDashboardQuery, validationRefreshMs } from "@/lib/dashboard-query"
import { useState, type FormEvent } from "react"
import { Link } from "react-router"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { apiQuery, postApi } from "@/lib/api"
import { PageHeading } from "@/components/common/page-heading"
import { Choice } from "@/components/common/filters"
import { Button } from "@/components/ui/button"
import { Card, CardDescription, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"

type Profile = { host:string; path:string; realm:string; repository:string; verified:string }
type Rule = { dev:string; prod:string; path:string }
type Config = { revision:number; profiles:Record<string,Profile>; default:string; projects:Record<string,Rule> }
const base = "/admin/registries"
const catalog = apiQuery<Config>(base)
const labelStyle = "grid min-w-0 gap-2 text-sm font-medium"
const hint = "text-sm text-muted-foreground"

function RegistryForm({config, name, close}:{config:Config; name:string; close:(message?:string)=>void}) {
  const client = useQueryClient()
  const guard=useDraftGuard()
  const profile = config.profiles[name]
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState("")
  const [result,setResult] = useState("")
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const test = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value")==="test"
    const fields = new FormData(form)
    const body = {...Object.fromEntries(fields), default:fields.has("default"), revision:config.revision}
    setBusy(true)
    setError("")
    setResult("")
    try {
      const response = await postApi(base+(test?"/test":"/save"),body,"Registry check failed.")
      if(test) {
        const {digest} = await response.json()
        setResult("Manifest verified · "+digest)
      } else {
        guard.finish()
        form.reset()
        void client.invalidateQueries({queryKey:activityKey})
      await client.invalidateQueries({queryKey:catalog.queryKey})
        close("Registry saved. Automatic environments update on the next sync.")
      }
    } catch(e) {
      setError((e as Error).message)
    } finally { setBusy(false) }
  }
  return <Card className="p-5">
    <CardTitle>{name ? "Edit "+name : "New registry"}</CardTitle>
    {guard.prompt}
    <form onSubmit={submit} autoComplete="off" onChange={()=>{guard.edit();setResult("")}}>
      <fieldset disabled={busy} className="grid gap-4 md:grid-cols-2">
        <label className={labelStyle}>Registry ID<Input name="name" defaultValue={name} readOnly={!!name} required pattern="[a-z][a-z0-9\-]{0,39}" placeholder="team-images"/></label>
        <label className={labelStyle}>Registry host<Input name="host" defaultValue={profile?.host} required placeholder="registry.example.org"/></label>
        <label className={labelStyle}>Repository scope<Input name="path" defaultValue={profile?.path} required placeholder="team/"/></label>
        <label className={labelStyle}>Test repository<Input name="repository" defaultValue={profile?.repository} required placeholder="team/api"/></label>
        <p className={hint+" md:col-span-2"}>Use a path like team/api for one image or team/ for all repositories under it. Use {"{project}"} for the project ID. Test with an existing tagged repository.</p>
        <label className={labelStyle+" md:col-span-2"}>Token URL (optional)<Input name="realm" type="url" defaultValue={profile?.realm} placeholder="https://gitlab.example.org/jwt/auth"/></label>
        <p className={hint+" md:col-span-2"}>Only enter a trusted token endpoint for a separate authentication server. It will receive these credentials.</p>
        <label className={labelStyle}>Username<Input name="username" required={!profile}/></label>
        <label className={labelStyle}>Pull token<Input name="token" type="password" autoComplete="new-password" required={!profile}/></label>
        {profile && <p className={hint+" md:col-span-2"}>Leave both blank to keep credentials. Changing either endpoint requires a new login. Changes affect every project using this registry.</p>}
        <label className="flex items-center gap-2 text-sm md:col-span-2"><input type="checkbox" name="default" defaultChecked={!!name && config.default===name}/>Use as default for projects without a specific rule</label>
        {error && <p role="alert" className="text-sm text-destructive md:col-span-2">{error}</p>}
        {result && <p role="status" className="break-all text-sm md:col-span-2">{result}</p>}
        <div className="flex flex-wrap gap-2 md:col-span-2">
          <Button type="submit" variant="outline" value="test">Test connection</Button>
          <Button type="submit" value="save">{busy?"Checking…":"Verify and save"}</Button>
          <Button type="button" variant="ghost" onClick={()=>guard.request(()=>close())}>Cancel</Button>
        </div>
      </fieldset>
    </form>
  </Card>
}

export function Registries() {
  const query = useQuery(catalog)
  const [edit,setEdit] = useState<{name:string;config:Config}>()
  const [message,setMessage] = useState("")
  const config = query.data
  const nav=useResourceNavigation("registry",[],!!config)
  if(nav.id){
    const profile=config && Object.hasOwn(config.profiles,nav.id)?config.profiles[nav.id]:undefined
    return <ResourcePage name="Registry" back="Registries" close={nav.close}>
     {query.error?<p role="alert">{query.error.message}</p>:profile?<div className="min-w-0 space-y-4">
       <h2 className="break-all text-lg font-semibold">{nav.id}</h2>
       <p className="break-all font-mono text-sm">{profile.host}/{profile.path}</p>
       <p className={hint}>Verified on save · {new Date(profile.verified).toLocaleString()}</p>
       <RegistryImages key={nav.id} name={nav.id}/>
     </div>:<p role="status">{config?"Registry unavailable.":"Loading…"}</p>}
    </ResourcePage>
  }
  function open(name:string) {
    if(config) setEdit({name,config})
    setMessage("")
  }
  return <div className="grid min-w-0 gap-5">
    <PageHeading title="Registries" demo={false} description={<Link className="underline" to="/activity?resource=registry">Registry history</Link>}
      action={<Button onClick={()=>open("")} disabled={!config || !!edit}>New registry</Button>}/>
    {query.error && <p role="alert">{query.error.message}</p>}
    {message && <p role="status" className={hint}>{message}</p>}
    {edit && <RegistryForm {...edit} close={msg=>{setEdit(undefined);setMessage(msg??"")}}/>}
    {config && !edit && !Object.keys(config.profiles).length && <Card className="p-5">
      <CardTitle>No Portal registries yet</CardTitle>
      <CardDescription>Existing file-based rules and manual credentials remain active.</CardDescription>
    </Card>}
    {config && !edit && Object.entries(config.profiles).map(([name,p])=><Card key={name} className="flex flex-row flex-wrap items-center justify-between gap-4 p-5">
      <div className="min-w-0 space-y-1">
        <CardTitle><button className="focus-ring hover:underline" data-resource-key={name} disabled={!!edit} onClick={()=>nav.open(name)}>{name}</button>{config.default===name?" · Default":""}</CardTitle>
        <p className="break-all font-mono text-sm">{p.host}/{p.path}</p>
        <CardDescription>Verified on save · {new Date(p.verified).toLocaleString()}</CardDescription>
      </div>
      <Button variant="outline" disabled={!!edit} onClick={()=>open(name)}>Edit</Button>
    </Card>)}
  </div>
}

export function ProjectRegistry({project}:{project:string}) {
  const query = useQuery(catalog)
  const live = useDashboardQuery({
    ...apiQuery<Record<string,{scope:string;mode:string;profile:string}>>(base+"/projects/"+project),
    refetchInterval: validationRefreshMs,
  })
  const [message,setMessage] = useState("")
  if(!query.data?.profiles) return query.error ? <p role="alert">{query.error.message}</p> : null
  return <Card className="mb-4 gap-4 p-5">
    <CardTitle>Service registry</CardTitle>
    <CardDescription>Manual pull secrets are preserved. Existing service image addresses stay unchanged. <Link className="underline" to="/registries">Manage registries</Link></CardDescription>
    <div className="grid gap-3 md:grid-cols-2">
      {Object.entries(live.data??{}).map(([env,current])=><div key={env} className="rounded-md border p-3 text-sm">
        <p className="font-medium">{env==="dev"?"Development":"Production"} · {current.mode} {current.profile}</p>
        <p className="break-all font-mono text-xs text-muted-foreground">{current.scope || "No repository scope reported"}</p>
      </div>)}
    </div>
    {live.error && <p role="alert">Unable to read active pull settings.</p>}
    {message && <p className={hint} role="status">{message}</p>}
    <Assignment notify={setMessage} key={query.data.revision} project={project} config={query.data}/>
  </Card>
}

function Assignment({project,config,notify}:{project:string;config:Config;notify:(message:string)=>void}) {
  const client = useQueryClient()
  const [rule,setRule] = useState<Rule>(config.projects[project]??{dev:"",prod:"",path:""})
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState("")
  const options = Object.entries(config.profiles).map(([id,p])=>[id,id+" · "+p.host+"/"+p.path] as const)
  if(!options.length) return <p className={hint}>Using existing cluster settings.</p>
  async function save() {
    setBusy(true)
    setError("")
    try {
      notify("")
      await postApi(base+"/projects/"+project,{...rule,revision:config.revision},"Unable to save registry settings.")
      notify("Settings saved. Active scopes above refresh automatically after synchronization.")
      void client.invalidateQueries({queryKey:activityKey})
      await client.invalidateQueries({queryKey:catalog.queryKey})
    } catch(e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  return <div className="grid gap-4 md:grid-cols-2">
    <div className={labelStyle}>Development<Choice label="Development registry" className="w-full" value={rule.dev}
      options={[["","Inherit project rule or default"+(config.default?" · "+config.default:"")],...options]}
      onChange={dev=>setRule({...rule,dev,path:""})}/></div>
    <div className={labelStyle}>Production<Choice label="Production registry" className="w-full" value={rule.prod}
      options={[["","Same as development"],...options]} onChange={prod=>setRule({...rule,prod})}/></div>
    {rule.dev && <label className={labelStyle+" md:col-span-2"}>Narrow both environments to a repository or prefix (optional)
      <Input value={rule.path} onChange={e=>setRule({...rule,path:e.target.value})} placeholder={config.profiles[rule.dev]?.path.replace("{project}",project)}/></label>}
    {error && <p role="alert" className="text-sm text-destructive md:col-span-2">{error}</p>}
    <Button className="w-fit" disabled={busy} onClick={save}>Save registry settings</Button>
  </div>
}
