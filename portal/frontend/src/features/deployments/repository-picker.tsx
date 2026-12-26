import { useInfiniteQuery } from "@tanstack/react-query"
import { readApi } from "@/lib/api"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Choice, choices } from "@/components/common/filters"

type Page = { scope:string; items:string[]; next:string|null; available:boolean }
export function useRepositories(project:string, env:string) {
  const path = "/projects/"+project+"/services/"+env+"/repositories"
  const query = useInfiniteQuery({
    queryKey:[path], initialPageParam:"", gcTime:0,
    queryFn:({pageParam,signal})=>readApi<Page>(path+(pageParam?"?after="+encodeURIComponent(pageParam):""),signal),
    getNextPageParam:page=>page.next,
    retry:false,refetchOnWindowFocus:false,refetchOnReconnect:false,
  })
  const first = query.data?.pages[0]
  const scope = first?.scope ?? ""
  return {query, scope, exact:!!scope && !scope.endsWith("/")}
}

export function RepositoryPicker({catalog,known,value,select}:{
  catalog:ReturnType<typeof useRepositories>; known:string[]; value:string
  select:(repo:string, browse:boolean)=>void
}) {
  const {query,scope,exact} = catalog
  if(query.isPending) return <p role="status">Loading image repositories…</p>
  if(exact) return <div>Image repository
    <p className="mt-1 rounded-md border bg-muted p-2 font-mono text-xs break-all">{scope}</p>
  </div>
  const pages = query.data?.pages ?? []
  const options = [...new Set([
    ...pages.filter(page=>page.scope===scope).flatMap(page=>page.items),
    ...known.filter(repo=>scope && repo.startsWith(scope)),
  ])].sort()
  return <div className="min-w-0 space-y-2">
    {scope && <p>Registry scope · <code className="break-all text-xs">{scope}</code></p>}
    {options.length>0 && <Choice label="Choose image repository" searchable className="w-full"
      options={choices(options)} value={value} onChange={repo=>select(repo,true)}/>}
    {query.hasNextPage && <Button type="button" variant="outline" size="sm" disabled={query.isFetching}
      onClick={()=>void query.fetchNextPage()}>{query.isFetching?"Loading…":"Load more repositories"}</Button>}
    {query.error && <p role="alert" className="text-destructive">{query.error.message}</p>}
    {pages.some(page=>!page.available) && <p className="text-xs text-muted-foreground">
      Catalog unavailable. Enter the repository path or use a previously deployed image if listed.
    </p>}
    <label className="block">{scope?"Repository path":"Image repository"}
      <Input required value={scope && value.startsWith(scope)?value.slice(scope.length):value}
        placeholder={scope?"api or group/api":"registry.example.org/team/api"}
        onChange={event=>{
          const text=event.target.value.trim()
          select(!text || text.startsWith(scope)?text:scope+text,false)
        }}/>
    </label>
  </div>
}
