import { expect, test } from "@playwright/test"

test("an administrator can test, save and reopen a registry without retrieving the token",async ({page})=>{
  let saved=false
  await page.route("**/api/v1/**", async route=>{
    const path = new URL(route.request().url()).pathname.slice("/api/v1".length)
    const profile={host:"registry.example.org",path:"team/",repository:"team/api",realm:"",verified:new Date().toISOString()}
    if(path==="/auth/session") return route.fulfill({json:{status:"authenticated",user:{id:"operator",name:"Operator",admin:true,projects:[],roles:{}}}})
    if(path==="/admin/registries") return route.fulfill({json:{revision:Number(saved),projects:{},profiles:saved?{images:profile}:{},default:""}})
    if(path.startsWith("/admin/registries/")) {
      expect(route.request().postDataJSON()).toMatchObject({name:"images",username:"reader",token:"test-only"})
      saved = path.endsWith("/save")
      return route.fulfill({json:{digest:"sha256:"+"1".repeat(64)}})
    }
    return route.fulfill({json:{items:[]}})
  })
  await page.goto("/registries")
  await page.getByRole("button",{name:"New registry"}).click()
  for(const [label,value] of Object.entries({"Registry ID":"images","Registry host":"registry.example.org","Repository scope":"team/","Test repository":"team/api",Username:"reader","Pull token":"test-only"})){
    await page.getByLabel(label,{exact:true}).fill(value)
  }
  await page.getByRole("button",{name:"Test connection"}).click()
  await expect(page.getByText(/Manifest verified/)).toBeVisible()
  expect(saved).toBe(false)
  await page.getByRole("button",{name:"Verify and save"}).click()
  await page.getByRole("button",{name:"Edit images",exact:true}).click()
  await expect(page.getByLabel("Pull token")).toHaveValue("")
  await expect(page.getByLabel("Registry host")).toHaveValue("registry.example.org")
})
