import { expect, test } from "@playwright/test"
import { mockPortal, alpha } from "./portal-fixture"

const base = "/projects/alpha/pipelines"
const runs = base + "/alpha-check/runs"
const run = { id:"manual__2026-12-27T01:10:00+00:00", state:"success", time:"2026-12-27T01:10:00Z", duration:15 }
const task = { id:"write", state:"success", index:-1, attempt:1, duration:7 }

test("developer inspects tasks, reads logs and follows a manual submission", async ({page}) => {
  const {responses} = await mockPortal(page)
  responses["/projects/alpha"] = alpha
  responses[base] = {dags:["alpha-check"], can_run:true}
  responses[runs] = {runs:[run], paused:false, more:false}
  responses[runs + "/" + encodeURIComponent(run.id) + "/tasks"] = {tasks:[task]}
  responses[runs + "/" + encodeURIComponent(run.id) + "/logs"] = {text:"PROJECT_WRITE_OK"}
  let submitted = ""
  await page.route("**/api/v1" + runs, async route => {
    const id = route.request().postDataJSON().request_id
    submitted = "portal__" + id
    const next = {...run, id:submitted, state:"queued"}
    responses[runs] = {runs:[next,run], paused:false, more:false}
    responses[runs + "/" + submitted + "/tasks"] = {tasks:[{...task,state:"pending",attempt:0}]}
    await route.fulfill({json:next})
  })
  await page.goto("/projects/alpha")
  await page.getByRole("tab",{name:"Pipelines"}).click()
  await page.getByRole("button",{name:"Logs for write"}).click()
  await expect(page.getByText("PROJECT_WRITE_OK")).toBeVisible()
  await page.getByRole("button",{name:"Run",exact:true}).click()
  await expect(page.getByText("queued",{exact:true})).toBeVisible()
  await expect(page.getByText(submitted)).toBeVisible()
  await expect(page.getByText("PROJECT_WRITE_OK")).toHaveCount(0)
  await page.setViewportSize({width:360,height:720})
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
})

test("viewer sees task state without execution or log controls",async ({page}) => {
  const {responses} = await mockPortal(page)
  responses["/projects/alpha"] = alpha
  responses[base] = {dags:["alpha-check"],can_run:false}
  responses[runs] = {runs:[run],paused:false,more:false}
  responses[runs + "/" + encodeURIComponent(run.id) + "/tasks"] = {tasks:[task]}
  await page.goto(base)
  await expect(page.getByText("1 / 1 succeeded")).toBeVisible()
  await expect(page.getByRole("button",{name:/^(Run|Logs for write)$/})).toHaveCount(0)
})

test("Airflow history waits for discovery without submitting a run", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/projects/alpha"] = alpha
  responses[base] = { dags: ["alpha-check"], can_run: true }
  let checks = 0
  await page.route("**/api/v1" + runs + "?*", async route => {
    expect(route.request().method()).toBe("GET")
    if (++checks === 1) await route.fulfill({ status: 424, json: { detail: "Waiting for Airflow" } })
    else await route.fulfill({ json: { runs: [], paused: false, more: false } })
  })
  await page.goto(base)
  await expect(page.getByText(/Preparing pipeline/)).toBeVisible()
  await expect(page.getByRole("button", { name: "Run", exact: true })).toHaveCount(0)
  await expect(page.getByText("Run history")).toBeVisible({ timeout: 12000 })
  expect(checks).toBe(2)
})
