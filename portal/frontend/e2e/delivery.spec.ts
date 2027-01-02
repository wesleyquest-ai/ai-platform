import { test, expect } from "@playwright/test"

test("service metrics, live pod selection and development tag opt-in",async({page})=>{
  const row={project:"project-a",namespace:"project-a-dev",service:"demo",application:"project-a-demo-dev",
    environment:"dev",managed:true,health:"Healthy",sync:"Synced",ready:2,desired:2,images:[],history:[],conditions:[],
    state:"Progressing",stage:"replacing",pod_settings:{cpu:"100m",memory:"128Mi",port:8000},
    traffic:{requests:47,errors:2,end:600},rollout:{updated:2,available:2,events:[],replicas:[],issues:[],pods:["demo-a","demo-b"].map(name=>({name,is_ready:true}))}}
  const base="/projects/project-a"
  let enabled=false
  await page.route("**/api/v1/**",async route=>{
    const req=route.request()
    const path=new URL(req.url()).pathname.slice("/api/v1".length)
    if(path.endsWith("/delivery")){
      if(req.method()==="POST"){
        const body=req.postDataJSON()
        expect(body).toEqual({uid:"uid",generation:enabled?"v1":null,tag:enabled?null:"dev"})
        enabled=!enabled
        return route.fulfill({json:{enabled}})
      }
      return route.fulfill({json:{uid:"uid",rule:enabled?{generation:"v1",repository:"host.test/team/demo",tag:"dev",observed:"sha256:123456789abc",status:"Watching",checked_at:new Date().toISOString()}:null}})
    }
    if(path.endsWith("/logs"))return route.fulfill({json:{containers:["app"],container:"app",text:"Log from "+path.split("/").at(-2)}})
    const data:Record<string,unknown>={
      "/auth/session":{status:"authenticated",user:{id:"owner",name:"Owner",admin:false,projects:["project-a"],roles:{"project-a":"owner"}}},
      "/projects":{demo:false,items:[{id:"project-a",name:"Alpha",namespace:"project-a-dev",status:"Healthy",pod_count:2}]},
      "/deployments":[row,{...row,environment:"prod",application:"project-a-demo-prod",stage:"available",state:"Healthy",
        pod_settings:{...row.pod_settings,cpu:"500m"}}],
      [base+"/pod-metrics"]:{"demo-a":{cpu:0.5,memory:2**29},"demo-b":{cpu:0.25,memory:2**29},other:{cpu:2,memory:2**30}},
      [base+"/services/dev/demo/settings"]:{runtime:{variables:{},secrets:{}},head:"a".repeat(40),uid:"uid",prune:true,resources:{cpu:100,memory:128,replicas:1},exposure:"internal"},
    }
    return route.fulfill({json:data[path]??{items:[]}})
  })
  await page.goto("/deployments")
  await page.getByRole("button",{name:"demo",exact:true}).click()
  await expect(page.getByText(/Previous pods are still present/)).toBeVisible()
  const comparison=page.getByRole("table",{name:"Environment comparison"})
  await expect(comparison.getByRole("row",{name:/CPU request differs/})).toHaveText(/100m.*500m/)
  await page.getByRole("tab",{name:"Metrics"}).click()
  await expect(page.getByText("0.75 cores",{exact:true})).toBeVisible()
  await expect(page.getByText("1 GiB",{exact:true})).toBeVisible()
  await expect(page.getByText("47",{exact:true})).toBeVisible()
  await page.getByRole("tab",{name:"Logs"}).click()
  await expect(page.getByText("Log from demo-a")).toBeVisible()
  await page.getByLabel("Service pod").click()
  await page.getByRole("option",{name:"demo-b"}).click()
  await expect(page.getByText("Log from demo-b")).toBeVisible()
  await page.getByRole("tab",{name:"Settings"}).click()
  await page.getByRole("button",{name:"Verify tag and enable"}).click()
  await expect(page.getByText("host.test/team/demo:dev")).toBeVisible()
  await page.getByRole("button",{name:"Disable auto deploy"}).click()
  await expect(page.getByRole("button",{name:"Verify tag and enable"})).toBeVisible()
})
