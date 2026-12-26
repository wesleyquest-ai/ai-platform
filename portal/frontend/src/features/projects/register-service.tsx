import { RuntimeFields, runtimeRows, payload, invalid, RuntimeReview } from "@/components/common/runtime-fields"
import { ServiceExposure, modeName } from "./service-exposure"
import { bounds, scale, toApi } from "@/lib/resource-units"
import { Choice, environments } from "@/components/common/filters"
import { useServiceProgress } from "./service-operations"
import { useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useSearchParams } from "react-router"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Sheet,SheetContent,SheetDescription,SheetTitle } from "@/components/ui/sheet"
import { ImagePicker,type ImageChoice } from "./image-picker"

type Props = {project:string; production:boolean; env:string}
export function RegisterService(props:Props) {
  const [open,setOpen]=useState(false)
  return <>
    <Button className="ml-auto" onClick={()=>setOpen(true)}>Register service</Button>
    {open && <Registration {...props} close={()=>setOpen(false)}/>}
  </>
}

function Registration({project,production,env,close}:Props & {close:()=>void}) {
  const progress=useServiceProgress()
  const client=useQueryClient()
  const [,setParams]=useSearchParams()
  const [target,setTarget]=useState(env==="prod" && production?"prod":"dev")
  const [exposure,setExposure]=useState("internal")
  const [name,setName]=useState("")
  const [repository,setRepository]=useState("")
  const [readiness,setReadiness]=useState("/")
  const [rows,setRows]=useState(()=>runtimeRows())
  const [source,setSource]=useState("")
  const [image,setImage]=useState<ImageChoice>({digest:""})
  const [settings,setSettings]=useState({port:"8000",cpu:"100",memory:"128",replicas:target==="prod"?"2":"1"})
  const [review,setReview]=useState(false)
  const [confirmed,setConfirmed]=useState(false)
  const prod=target==="prod"
  const app=project+"-"+name+"-"+target
  const resources=[
    ["port","Container port",1024,65535],
    ["cpu","CPU per pod (cores)",1,100000],
    ["memory","Memory per pod (GiB)",16,1048576],
    ["replicas","Replicas",1,100],
  ] as const
  const save=useMutation({
    retry:false,
    mutationFn:async()=>{
      const response=await fetch("/api/v1/projects/"+project+"/services/"+target,{
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({runtime:payload(rows),name,repository,source:source||null,...image,readiness_path:prod?readiness:"/",
          ...Object.fromEntries(resources.map(([k])=>[k,Number(settings[k])])),
          exposure,confirmation:prod||exposure==="public"?app:""}),
      })
      const data=await response.json()
      if(!response.ok)throw new Error(typeof data.detail==="string"?data.detail:"Check the service details and repository URL.")
      return data as {operation_id:string;revision:string;application:string}
    },
    onSuccess:(result)=>{setRows([]);progress(result);if(result.operation_id)close();void client.invalidateQueries({predicate:q=>String(q.queryKey[0]).startsWith("/deployments")})},
  })
  return <Sheet open onOpenChange={open=>{if(!open && !save.isPending)close()}}>
    <SheetContent className="w-full gap-5 overflow-y-auto p-6 text-sm sm:max-w-xl [overflow-wrap:anywhere]" showCloseButton={!save.isPending}>
      <SheetTitle>{save.data?"Service registered":review?"Review registration":"Register service"}</SheetTitle>
      <SheetDescription>{project} · {prod?"Production":"Development"}</SheetDescription>
      {save.data?<div className="space-y-4">
        <p>{save.data.application} · GitOps {save.data.revision.slice(0,8)}</p>
        <p>Argo CD will pick up the registration. {prod?"Once the service appears, open Deploy and review the first deployment.":"Development deploys automatically."}</p>
        <Button onClick={()=>{setParams({env:target});close()}}>View deployments</Button>
      </div>:review?<div className="space-y-4">
        <h3 className="font-semibold">{app}</h3>
        <p>{repository}{image.tag?" · "+image.tag:""}</p>
        <code className="block">{image.digest}</code>
        {source && <p>{source}</p>}
        <p>ClusterIP · TCP {settings.port} · {settings.replicas} pod(s)</p>
        <p>{Number(settings.cpu)/1000} cores · {Number(settings.memory)/1024} GiB per pod</p>
        {prod&&<p>HTTP readiness · {readiness} · Allow one temporary pod for updates.</p>}
        <RuntimeReview rows={rows}/>
        <p>Service access · {modeName(exposure)}</p>
        {prod||exposure==="public"?<label className="flex items-start gap-2 rounded-md border border-amber-500 p-3">
          <input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} className="mt-1"/>
          {exposure==="public"?"Allow unauthenticated external access":"Register in production"} · {app}. {prod?"The first deployment requires a separate action.":"Development deploys automatically."}
        </label>:<p>Development deploys automatically. Use Promote to add production later.</p>}
        {save.error && <p className="text-destructive" role="alert">{save.error.message}</p>}
        <div className="flex gap-2">
          <Button variant="outline" disabled={save.isPending} onClick={()=>{setReview(false);save.reset()}}>Back</Button>
          <Button disabled={save.isPending || save.isError || ((prod||exposure==="public")&&!confirmed)} onClick={()=>save.mutate()}>
            {save.isPending?"Registering…":prod?"Register service":"Register and deploy"}
          </Button>
        </div>
      </div>:<form className="space-y-4" onSubmit={e=>{e.preventDefault();setConfirmed(false);setReview(true)}}>
        <div className="grid gap-3 sm:grid-cols-2">
          <label>Service name<Input required maxLength={Math.min(48,63-project.length-target.length-2)}
            pattern="[a-z]([a-z0-9\-]*[a-z0-9])?" placeholder="demo-api" value={name} onChange={e=>setName(e.target.value)}/></label>
          <label>Environment<Choice label="Environment" className="w-full" options={production?environments:environments.slice(0,1)} value={target}
            onChange={v=>{setRows([]);setTarget(v);setExposure("internal");setSettings({...settings,replicas:v==="prod"?"2":"1"});setImage({digest:""})}}/></label>
        </div>
        <label className="block">Image repository<Input required placeholder="registry.example.org/team/api" value={repository}
          onChange={e=>{setRepository(e.target.value.trim());setImage({digest:""})}}/></label>
        <ImagePicker key={target+":"+repository} project={project} env={target} repository={repository} value={image} select={setImage}/>
        <label className="block">Git repository · optional<Input type="url" pattern="https://.+" value={source}
          onChange={e=>setSource(e.target.value)} placeholder="https://git.example.org/team/app"/></label>
        <div className="grid grid-cols-2 gap-3">
          {resources.map(([k,label,min,max])=><label key={k}>{label}
            <Input type="number" {...bounds(k,min,max)} required key={k==="replicas"?target:k} defaultValue={Number(settings[k])/scale(k)}
              onChange={e=>setSettings({...settings,[k]:String(toApi(k,e.target))})}/>
          </label>)}
        </div>
        <RuntimeFields rows={rows} change={setRows}/>
        <ServiceExposure value={exposure} onChange={setExposure}/>
        {prod?<label className="block">HTTP readiness path<Input maxLength={128} required value={readiness} onChange={e=>setReadiness(e.target.value)}/></label>:<p>Register once here, then use Promote to deploy the tested image to production.</p>}
        <p className="text-xs text-muted-foreground">CPU and memory requests equal limits. The image must run as UID 10001 with a read-only root filesystem. External routes support HTTP and WebSockets.</p>
        <div className="sticky bottom-0 bg-background py-2"><Button type="submit" disabled={!!invalid(rows)||!/^sha256:[0-9a-f]{64}$/.test(image.digest) || app.length>63}>Review registration</Button></div>
      </form>}
    </SheetContent>
  </Sheet>
}
