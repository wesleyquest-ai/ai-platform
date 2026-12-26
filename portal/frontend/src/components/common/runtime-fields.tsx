import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

export type Runtime = { variables: Record<string, string>; secrets: Record<string, null> }
type Row = { name: string; secret: boolean; value: string; stored?: boolean }
export function runtimeRows(data?: Runtime): Row[] {
  return [
    ...Object.entries(data?.variables ?? {}).map(([name,value]) => ({ name, value, secret:false })),
    ...Object.keys(data?.secrets ?? {}).map(name => ({ name, value:"", secret:true, stored:true })),
  ]
}

export function payload(rows: Row[]) {
  return {
    variables: Object.fromEntries(rows.filter(r=>!r.secret).map(r=>[r.name,r.value])),
    secrets: Object.fromEntries(rows.filter(r=>r.secret).map(r=>[r.name,r.stored && !r.value ? null : r.value])),
  }
}

export function invalid(rows: Row[]) {
  const names = new Set(rows.map(r=>r.name))
  if (names.size !== rows.length) return "Each name must be unique across variables and secrets."
  if (rows.some(r=>!r.secret && /(^|_)(PASSWORD|PASSWD|SECRET|TOKEN|API_KEY|PRIVATE_KEY|ACCESS_KEY)$/.test(r.name)))
    return "Use a secret for credentials."
}

export function RuntimeFields({rows,change}:{rows:Row[];change:(rows:Row[])=>void}) {
  const update=(i:number, patch:Partial<Row>)=>change(rows.map((row,j)=>i===j?{...row,...patch}:row))
  return <div className="space-y-4">
    {[false,true].map(secret=><section key={String(secret)} className="space-y-2 border-t pt-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">{secret?"Secrets":"Environment variables"}</h3>
        <Button type="button" variant="outline" size="sm" disabled={rows.length>=64}
          onClick={()=>change([...rows,{name:"",value:"",secret}])}>Add {secret?"secret":"variable"}</Button>
      </div>
      <p className="text-xs text-muted-foreground">{secret?
        "Stored in Kubernetes for this environment. Leave existing values blank to keep them.":
        "Values are visible in Git history. Put credentials in Secrets."}</p>
      {rows.map((r,i)=>r.secret===secret && <div key={i} className="flex items-center gap-2">
        <Input required pattern="[A-Z_][A-Z0-9_]*" maxLength={128} placeholder={secret?"API_KEY":"APP_ENV"}
          aria-label={secret?"Secret name":"Variable name"} readOnly={r.stored} value={r.name}
          autoComplete="off" onChange={e=>update(i,{name:e.target.value})}/>
        <Input type={secret?"password":"text"} required={secret&&!r.stored} autoComplete={secret?"new-password":"off"}
          aria-label={secret?"Secret value":"Variable value"} placeholder={r.stored?"Keep existing":"Value"}
          maxLength={secret?16384:4096} value={r.value} onChange={e=>update(i,{value:e.target.value})}/>
        <Button type="button" variant="ghost" size="sm" aria-label={"Remove "+r.name}
          onClick={()=>change(rows.filter((_,j)=>j!==i))}>Remove</Button>
      </div>)}
    </section>)}
    {invalid(rows)&&<p role="alert" className="text-destructive">{invalid(rows)}</p>}
  </div>
}

export function RuntimeReview({rows,before}:{rows:Row[];before?:Runtime}) {
  const removed=runtimeRows(before).filter(old=>!rows.some(r=>r.name===old.name&&r.secret===old.secret))
  if(!rows.length&&!removed.length)return null
  return <div className="space-y-1 rounded-md border p-3">
    <h3 className="font-semibold">Environment variables and secrets</h3>
    {rows.map(r=><p key={r.name}><code>{r.name}</code> · {r.secret?
      (r.stored?(r.value?"Replace secret":"Keep secret"):"New secret"):r.value||"(empty)"}</p>)}
    {removed.map(r=><p key={r.name} className="text-destructive">Remove {r.secret?"secret":"variable"} · {r.name}</p>)}
  </div>
}
