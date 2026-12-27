import { expect, test } from "@playwright/test"

test("service settings preserve stored credentials and mask replacements", async ({page})=>{
  const row={project:"alpha",namespace:"alpha-dev",service:"api",application:"alpha-api-dev",
    environment:"dev",managed:true,health:"Healthy",sync:"Synced",ready:1,desired:1,images:[],history:[],conditions:[]}
  let saved:unknown
  await page.route("**/api/v1/**",async route=>{
    const path=new URL(route.request().url()).pathname.slice("/api/v1".length)
    const responses:Record<string,unknown>={
      "/auth/session":{status:"authenticated",user:{id:"owner",name:"Owner",admin:true,projects:["alpha"],roles:{alpha:"owner"}}},
      "/projects":{demo:false,items:[{id:"alpha",name:"Alpha",namespace:"alpha-dev",status:"Healthy",pod_count:1}]},
      "/deployments":[row],
      "/projects/alpha/services/dev/api/settings":{runtime:{variables:{APP_ENV:"dev"},secrets:{API_KEY:null,DB_PASSWORD:null}},
        head:"a".repeat(40),uid:"owner",prune:true,resources:{cpu:100,memory:128,replicas:1},exposure:"internal"},
    }
    if(path.endsWith("/settings") && route.request().method()==="POST"){
      saved=route.request().postDataJSON()
      return route.fulfill({json:{revision:"b".repeat(40),submitted:true}})
    }
    await route.fulfill({json:responses[path]??{items:[]}})
  })
  await page.goto("/deployments")
  await page.getByRole("button",{name:"api",exact:true}).click()
  await page.getByRole("tab",{name:"Settings"}).click()
  const secret=page.getByLabel("Secret value").first()
  await expect(secret).toHaveAttribute("type","password")
  await expect(secret).toHaveValue("")
  await secret.fill("test-credential")
  await page.getByRole("tab",{name:"Overview"}).click()
  await page.getByRole("alertdialog").getByRole("button",{name:"Cancel"}).click()
  await expect(secret).toHaveValue("test-credential")
  await page.getByRole("button",{name:"Review settings"}).click()
  await expect(page.getByText(/Replace secret/)).toBeVisible()
  await expect(page.getByText("test-credential")).toHaveCount(0)
  await page.getByRole("button",{name:"Apply settings"}).click()
  await expect.poll(()=>saved).toMatchObject({runtime:{variables:{APP_ENV:"dev"},secrets:{API_KEY:"test-credential",DB_PASSWORD:null}}})
})
