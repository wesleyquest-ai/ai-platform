import { expect, test } from "@playwright/test"
import { mockPortal, alpha, session } from "./portal-fixture"

const base = "/projects/alpha/pipelines"
const runs = base + "/alpha-check/runs"
const run = {
  id: "manual__2026-12-27T01:10:00+00:00",
  state: "success",
  time: "2026-12-27T01:10:00Z",
  duration: 15,
}
const task = { id: "write", state: "success", index: -1, attempt: 1, duration: 7 }

test("developer inspects tasks, reads logs and follows a manual submission", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/projects/alpha"] = alpha
  responses[base] = { dags: ["alpha-check"], can_run: true }
  responses[runs] = { runs: [run], paused: false, more: false }
  responses[runs + "/" + encodeURIComponent(run.id) + "/tasks"] = { tasks: [task] }
  responses[runs + "/" + encodeURIComponent(run.id) + "/logs"] = { text: "PROJECT_WRITE_OK" }
  let submitted = ""
  await page.route("**/api/v1" + runs, async (route) => {
    const id = route.request().postDataJSON().request_id
    submitted = "portal__" + id
    const next = { ...run, id: submitted, state: "queued" }
    responses[runs] = { runs: [next, run], paused: false, more: false }
    responses[runs + "/" + submitted + "/tasks"] = { tasks: [{ ...task, state: "pending", attempt: 0 }] }
    await route.fulfill({ json: next })
  })
  await page.goto("/projects/alpha")
  await page.getByRole("tab", { name: "Pipelines" }).click()
  await expect(page.getByRole("region",{name:"Pipeline details"})).toHaveCount(0)
  await page.getByRole("button",{name:"alpha-check dev details"}).click()
  await page.getByRole("tab", { name: "Runs" }).click()
  await page.getByRole("region", { name: "Runs" }).getByRole("button").click()
  await expect(page.getByRole("tab", { name: "Tasks" })).toHaveAttribute("aria-selected", "true")
  await expect(page).toHaveURL(/tab=tasks/)
  await page.getByRole("button", { name: "Logs for write" }).click()
  await expect(page.getByRole("combobox", { name: "Task" })).toContainText("write")
  await expect(page.getByText("PROJECT_WRITE_OK")).toBeVisible()
  await page.getByRole("button", { name: "Run", exact: true }).click()
  await expect(page.getByText("queued", { exact: true })).toBeVisible()
  await expect(page.getByText(submitted)).toBeVisible()
  await expect(page.getByText("PROJECT_WRITE_OK")).toHaveCount(0)
  await page.setViewportSize({ width: 360, height: 720 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
})

test("viewer sees task state without execution or log controls", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/projects/alpha"] = alpha
  responses[base] = { dags: ["alpha-check"], can_run: false }
  responses[runs] = { runs: [run], paused: false, more: false }
  responses[runs + "/" + encodeURIComponent(run.id) + "/tasks"] = { tasks: [task] }
  await page.goto(base+"?dag=alpha-check")
  await page.getByRole("tab",{name:"Tasks"}).click()
  await expect(page.getByText("1 / 1 succeeded")).toBeVisible()
  await expect(page.getByRole("button", { name: /^(Run|Logs for write)$/ })).toHaveCount(0)
})

test("DEV and PROD for the same DAG share a row but keep history, graph and privileges separate", async ({
  page,
}) => {
  const { responses: r, calls } = await mockPortal(page)
  r["/projects/alpha"] = alpha
  const prod = base + "-prod"
  const devPath = base + "/train/runs",
    prodPath = prod + "/train/runs"
  r[base] = { dags: ["train"], can_run: true }
  r[prod] = { dags: ["train"], can_run: false }
  r[devPath] = { runs: [{ ...run, id: "devrun" }], more: false, paused: false }
  r[prodPath] = {
    runs: [{ ...run, id: "prodrun", type: "scheduled", duration: 3670 }],
    more: false,
    paused: false,
  }
  r[prodPath + "/prodrun/tasks"] = { tasks: [task] }
  r[devPath + "/devrun/tasks"] = { tasks: [task] }
  r[prod + "/train/graph"] = {
    nodes: [
      { id: "prepare", next: ["write"] },
      { id: "write", next: [] },
    ],
  }
  r["/pipelines/summary"] = { items: [{ paused: false, runs: [run] }] }
  await page.goto(base)
  await expect(page.getByRole("row").filter({ hasText: "train" })).toHaveCount(1)
  await page.getByRole("button", { name: "train prod details" }).click()
  const panel = page.getByRole("region", { name: "Pipeline details" })
  await expect(panel.getByText("prodrun")).toBeVisible()
  await expect(panel.getByText("1h 1m")).toBeVisible()
  await expect(panel.getByRole("button", { name: /^(Run|Logs for write|Roll back)$/ })).toHaveCount(0)
  await panel.getByRole("tab",{name:"Tasks"}).click()
  await panel.getByRole("button", { name: "Task flow" }).click()
  await expect(panel.getByText("prepare")).toBeVisible()
  expect(calls[devPath]).toBeUndefined()
  await page.getByRole("button", { name: "DEV",exact:true }).click()
  await expect(panel.getByText("devrun")).toBeVisible()
  await panel.getByRole("tab",{name:"Tasks"}).click()
  await expect(panel.getByRole("button", { name: "Logs for write" })).toBeVisible()
  await expect(panel.getByText("prodrun")).toHaveCount(0)
  await page.getByRole("button", { name: "Back to Pipelines" }).click()
  await page.setViewportSize({ width: 360, height: 740 })
  await page.getByRole("button", { name: "Filters", exact: true }).click()
  await page.getByRole("combobox", { name: "Environment" }).click()
  await page.getByRole("option", { name: "Production" }).click()
  await expect(page.getByRole("button", { name: "train dev details" })).toHaveCount(0)
  await page.getByRole("button", { name: "train prod details" }).click()
  await expect(panel.getByText("prodrun")).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
})

test("global directory keeps a production-only DAG on production and confirms before POST", async ({
  page,
}) => {
  const { responses: r, calls } = await mockPortal(page)
  r["/pipelines"] = { items: [{ project: "alpha", dag: "serve", environment: "prod" }], unavailable: [] }
  r["/pipelines/summary"] = { items: [{ paused: false, runs: [] }] }
  r[base + "-prod"] = { dags: ["serve"], can_run: true }
  const path = base + "-prod/serve/runs"
  r[path] = { runs: [], paused: false, more: false }
  let count = 0
  await page.route("**/api/v1" + path, async (route) => {
    count++
    await route.fulfill({ json: run })
  })
  await page.goto("/pipelines")
  await expect(page.getByRole("button",{name:"serve",exact:true})).toBeVisible()
  await page.getByRole("button", { name: "serve prod details" }).click()
  await page.getByRole("button", { name: "Run", exact: true }).click()
  expect(count).toBe(0)
  r[path] = { runs: [], paused: false, broken: true, more: false }
  await page.getByRole("button", { name: "Refresh runs" }).click()
  await expect(page.getByRole("button", { name: "Confirm production run" })).toBeDisabled()
  expect(count).toBe(0)
  r[path] = { runs: [], paused: false, more: false }
  await page.getByRole("button", { name: "Refresh runs" }).click()
  await page.getByRole("button", { name: "Confirm production run" }).click()
  await expect.poll(() => count).toBe(1)
  expect(calls[base]).toBeUndefined()
})

test("Overview finds scheduled failures beyond page one and links to grouped status filters", async ({
  page,
}) => {
  const { responses: r, calls } = await mockPortal(page)
  const items = Array.from({ length: 10 }, (_, i) => ({
    project: "alpha",
    environment: "prod",
    dag: "daily-" + i,
    health: {
      checked: run.time,
      stale: false,
      snapshot: {
        paused: false,
        runs: [{ ...run, type: "scheduled", state: i === 9 ? "failed" : "success" }],
      },
    },
  }))
  r["/pipelines"] = {
    items: [
      ...items,
      { ...items[9], environment: "dev" },
      { ...items[0], dag: "unknown", health: { checked: run.time, stale: true, snapshot: null } },
    ],
    unavailable: [],
  }
  await page.goto("/")
  await page.getByRole("link", { name: /Latest run failed/ }).click()
  await expect(page).toHaveURL(/pipelines\?status=Failed/)
  await expect(page.getByRole("button", { name: /All pipelines\s*11/ })).toBeVisible()
  await expect(page.getByRole("button", { name: /Failed\s*1/ })).toHaveAttribute("aria-pressed", "true")
  await expect(page.getByRole("row").filter({ hasText: "daily-9" })).toHaveCount(1)
  await expect(page.getByRole("button", { name: "daily-0 prod details" })).toHaveCount(0)
  await page.getByRole("button", { name: /Unavailable\s*1/ }).click()
  await expect(page.getByText(/Outdated/)).toBeVisible()
  expect(calls["/pipelines/summary"]).toBeUndefined()
})

test("release comparison and verification persist across page reload", async ({ page }) => {
  const { responses: r } = await mockPortal(page)
  r["/auth/session"] = { ...session, user: { ...session.user, roles: { alpha: "owner" } } }
  r["/projects/alpha"] = alpha
  r[base] = { dags: ["alpha-check"], can_run: true }
  r[base + "-prod"] = { dags: [], can_run: true }
  r[runs] = { runs: [], paused: false, more: false, schedule: "@daily", next_run: "2026-12-28T00:00:00Z" }
  const path = "/projects/alpha/pipeline-releases/alpha-check"
  r[path] = { items: [] }
  const row = {
    id: "op-1",
    action: "promote",
    phase: "loading",
    revision: "abcdef12",
    git_commit: "456abcde",
    started_at: run.time,
  }
  await page.route("**/api/v1" + path + "/promote", async (route) => {
    if (route.request().method() === "GET")
      return route.fulfill({
        json: {
          head: "head",
          uid: "uid",
          target: "target",
          revision: row.revision,
          current: "aaaa1111",
          images: ["new"],
          previous_images: ["old"],
        },
      })
    expect(route.request().postDataJSON()).toEqual({ head: "head", uid: "uid", target: "target" })
    r[path] = { items: [row] }
    await route.fulfill({ json: { operation: row.id, commit: row.git_commit } })
  })
  await page.goto(base + "?dag=alpha-check&env=dev")
  await expect(page.getByText("@daily")).toBeVisible()
  await page.getByRole("button", { name: "Promote to production" }).click()
  await expect(page.getByText("Remove · old")).toBeVisible()
  await page.getByRole("button", { name: "Confirm promotion" }).click()
  await expect(page.getByText(/Argo CD synced/)).toBeVisible()
  r[path] = { items: [{ ...row, phase: "verified" }] }
  await page.reload()
  await expect(page.getByText("Verified in Airflow")).toBeVisible()
  await expect(page.getByRole("link", { name: /Promotion ·/ })).toHaveAttribute(
    "href",
    "/activity?operation=op-1",
  )
})

test("Airflow history waits for discovery without submitting a run", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/projects/alpha"] = alpha
  responses[base] = { dags: ["alpha-check"], can_run: true }
  let checks = 0
  await page.route("**/api/v1" + runs + "?*", async (route) => {
    expect(route.request().method()).toBe("GET")
    if (++checks === 1) await route.fulfill({ status: 424, json: { detail: "Waiting for Airflow" } })
    else await route.fulfill({ json: { runs: [], paused: false, more: false } })
  })
  await page.goto(base+"?dag=alpha-check")
  await expect(page.getByText(/Preparing pipeline/)).toBeVisible()
  await expect(page.getByRole("button", { name: "Run", exact: true })).toHaveCount(0)
  await expect(page.getByText("No runs yet.")).toBeVisible({ timeout: 12000 })
  expect(checks).toBe(2)
})

test("project links compare verified DAG identities and open review without submitting", async ({ page }) => {
  const { responses: r } = await mockPortal(page)
  r["/auth/session"] = { ...session, user: { ...session.user, roles: { alpha: "owner" } } }
  r["/projects/alpha"] = alpha
  const items = ["dev", "prod"].map((environment, i) => ({
    environment,
    project: "alpha",
    dag: "alpha-check",
    health: { checked: run.time, snapshot: { runs: [run], stamp: (i ? "b" : "a").repeat(64) } },
  }))
  r["/pipelines"] = {
    items,
    bindings: items.map(({ project, environment }) => ({ project, environment, status: "Configured" })),
    unavailable: [],
  }
  r[base] = { dags: ["alpha-check"], can_run: true, health: { "alpha-check": items[0].health } }
  r[base + "-prod"] = { dags: ["alpha-check"], can_run: true, health: { "alpha-check": items[1].health } }
  r[runs] = { runs: [run, { ...run, id: "old", state: "failed" }], paused: false, more: false }
  r[runs + "/" + encodeURIComponent(run.id) + "/tasks"] = { tasks: [task] }
  const release = "/projects/alpha/pipeline-releases/alpha-check"
  r[release] = { items: [] }
  await page.route("**/api/v1" + release + "/promote", async (route) => {
    expect(route.request().method()).toBe("GET")
    await route.fulfill({ json: { images: ["candidate"], current: "old", revision: "new" } })
  })
  await page.goto("/projects/alpha")
  await page.getByText(/Production changes to review/).click()
  await page.getByRole("link", { name: "Review promotion" }).click()
  await expect(page.getByRole("button", { name: "Confirm promotion" })).toBeVisible()
  await expect(page.getByText(/Last 2 completed/)).toBeVisible()
  await page.goto(base)
  await expect(page.getByText("Versions differ")).toBeVisible()
})

test("portal rollout distinguishes target, running, database and degraded sync", async ({ page }) => {
  const { responses: r } = await mockPortal(page)
  r["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  const usage = { cpu_cores: 1, memory_bytes: 2 ** 30 }
  const row = {
    usage,
    limits: usage,
    requests: usage,
    service: "portal",
    namespace: "portal",
    pods: [{ name: "portal-backend-a", ready: true, phase: "Running", images: ["test/portal-backend:old"] }],
  }
  r["/infrastructure"] = {
    status: "live",
    evaluated_at: new Date().toISOString(),
    metrics_available: true,
    service_labels_available: true,
    usage,
    nodes: [],
    usage_groups: [{ name: "platform", usage, namespaces: [row] }],
  }
  r["/infrastructure/services/portal"] = {
    desired: { namespace: "portal", images: { "portal-backend": "test/portal-backend:new" } },
    schema: { missing: 1, latest: "019" },
    replicas: { "portal-backend": { desired: 2, ready: 1, updated: 1 } },
  }
  r["/infrastructure/services/gitops"] = {
    "portal": [{ name: "portal", sync: "OutOfSync", health: "Degraded", operation: "Failed" }],
  }
  r["/infrastructure/services/history"] = { namespaces: {} }
  await page.goto("/infrastructure/services")
  await page.locator('button[data-resource-key="portal"]').click()
  await expect(page.getByText("Version differs")).toBeVisible()
  await expect(page.getByText("1 / 2 ready")).toBeVisible()
  await expect(page.getByText(/migration.*missing/)).toBeVisible()
  await expect(page.getByText("Degraded")).toBeVisible()
  const app = {
    name: "portal",
    operation: "Running",
    health: "Progressing",
    sync: "OutOfSync",
    started: new Date().toISOString(),
  }
  r["/infrastructure/services/gitops"] = { "portal": [app] }
  await page.getByRole("button", { name: "Refresh", exact: true }).click()
  await expect(page.getByText("Rolling out", { exact: true })).toBeVisible()
  app.started = new Date(Date.now() - 16 * 60 * 1000).toISOString()
  await page.getByRole("button", { name: "Refresh", exact: true }).click()
  await expect(page.getByText("Rollout over 15 min")).toBeVisible()
})

test("a branching DAG draws each dependency and failed task logs stay opt-in", async ({ page }) => {
  const { responses: r, calls } = await mockPortal(page)
  r["/projects/alpha"] = alpha
  r[base] = { dags: ["alpha-check"], can_run: true }
  r[base + "-prod"] = { dags: [], can_run: false }
  r[runs] = { runs: [{ ...run, id: "bad", state: "failed" }], paused: false, more: false }
  r[runs + "/bad/tasks"] = {
    tasks: ["start", "left", "right", "join"].map((id) => ({
      ...task,
      id,
      state: id === "right" ? "failed" : "success",
    })),
  }
  r[base + "/alpha-check/graph"] = {
    nodes: [
      { id: "start", next: ["left", "right"] },
      { id: "left", next: ["join"] },
      { id: "right", next: ["join"] },
      { id: "join", next: [] },
    ],
  }
  r[runs + "/bad/logs"] = { text: "TEST_LOG" }
  await page.setViewportSize({ width: 360, height: 740 })
  await page.goto(base+"?dag=alpha-check")
  await page.getByRole("tab",{name:"Tasks"}).click()
  await page.getByRole("button", { name: "Task flow" }).click()
  const graph = page.getByRole("region", { name: "DAG dependencies" })
  await expect(graph.locator("path[marker-end]")).toHaveCount(4)
  await expect(graph.getByText("join", { exact: true })).toHaveCount(1)
  expect(calls[runs + "/bad/logs"]).toBeUndefined()
  await page.getByRole("button", { name: "Inspect first failure" }).click()
  await expect(page.getByText("TEST_LOG")).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
})

test("pipeline controls protect the selected environment and require the exact name",async({page})=>{
 const {responses:r}=await mockPortal(page)
 r["/projects/alpha"]=alpha
 r[base]={dags:["alpha-check"],can_run:true}
 r[runs]={runs:[],stamp:"a".repeat(64),paused:false,more:false}
 const changes:string[]=[]
 await page.route("**/api/v1/projects/alpha/pipeline-controls/dev/alpha-check/*",async route=>{
   const action=route.request().url().split("/").pop()!
   if(route.request().method()==="GET")return route.fulfill({json:{uid:"current",head:"head",target:"version"}})
   expect(route.request().postDataJSON()).toEqual({confirmation:"alpha-check",uid:"current",head:"head",target:"version"})
   changes.push(action)
   r[runs]={runs:[],stamp:"a".repeat(64),paused:true,more:false}
   await route.fulfill({json:{operation:"id"}})
 })
 await page.goto(base+"?dag=alpha-check")
 await page.getByRole("tab",{name:"Settings",exact:true}).click()
 await expect(page.getByRole("button",{name:"Pause before deleting"})).toBeDisabled()
 await page.getByRole("button",{name:"Pause schedule"}).click()
 const dialog = page.getByRole("alertdialog")
 await dialog.getByRole("button", { name: "Pause schedule" }).click()
 await expect(dialog).toBeHidden()
 await expect(page.getByText(/Schedule updated/)).toBeVisible()
 await page.getByRole("button",{name:"Delete pipeline"}).click()
 const button=page.getByRole("alertdialog").getByRole("button",{name:"Delete pipeline"})
 await expect(button).toBeDisabled()
 await page.getByLabel("Type alpha-check to confirm").fill("alpha-check")
 await button.click()
 await expect(page.getByText(/Removal submitted/)).toBeVisible()
 expect(changes).toEqual(["pause","delete"])
 r[base]={dags:[],connected:true,can_run:true}
 await page.getByRole("button",{name:"Refresh",exact:true}).click()
 await expect(page).toHaveURL(base)
 await expect(page.getByRole("region",{name:"Pipeline details"})).toHaveCount(0)
})

test("unversioned platform checks cannot be removed even when paused", async ({ page }) => {
  const { responses, calls } = await mockPortal(page)
  responses["/projects/alpha"] = alpha
  responses[base] = { dags: ["alpha-check"], can_run: true }
  responses[runs] = { runs: [], paused: true, more: false, stamp: null }
  await page.goto(base + "?dag=alpha-check")
  await page.getByRole("tab",{name:"Settings",exact:true}).click()
  await expect(page.getByRole("button", { name: /Delete unavailable/ })).toBeDisabled()
  await expect(page.getByRole("button", { name: "Resume schedule" })).toBeEnabled()
  expect(calls["/projects/alpha/pipeline-controls/dev/alpha-check/delete"]).toBeUndefined()
})

test("run page and selection survive reload without changing the catalog page", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/projects/alpha"] = alpha
  responses[base] = { dags: ["alpha-check"], can_run: true }
  const older = { ...run, id: "manual__older" }
  responses[runs + "/" + older.id + "/tasks"] = { tasks: [task] }
  await page.route("**/api/v1" + runs + "?*", async (route) => {
    const first = new URL(route.request().url()).searchParams.get("offset") === "0"
    await route.fulfill({ json: { runs: [first ? run : older], more: first, paused: false } })
  })
  await page.goto(base + "?dag=alpha-check&tab=runs&page=3")
  const history = page.getByRole("region", { name: "Runs" })
  await history.getByRole("button", { name: "Next" }).click()
  await expect(page).toHaveURL(/runPage=2/)
  await history.locator("button[aria-pressed]").click()
  await expect(page).toHaveURL(/run=manual__older/)
  await page.reload()
  await expect(page.getByText("1 / 1 succeeded")).toBeVisible()
  await page.getByRole("button", { name: "Back to Pipelines" }).click()
  await expect(page).toHaveURL(base + "?page=3")
})
