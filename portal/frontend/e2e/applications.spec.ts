import { test, expect } from "@playwright/test"
import { mockPortal, alpha, session } from "./portal-fixture"

const airflow = {
  id: "airflow",
  name: "Apache Airflow",
  category: "Data & pipelines",
  description: "Development workflows",
  path: "/pipelines",
  url: null,
  status: "Configured",
  connections: [{ project: "alpha", status: "Configured", count: 1 }],
}
test("legacy applications redirects and quick search respect tool permissions", async ({ page }) => {
  const { responses: r } = await mockPortal(page)
  r["/applications"] = { items: [airflow] }
  await page.goto("/applications")
  await expect(page).toHaveURL(/\/pipelines$/)
  await expect(page.getByRole("link", { name: "Applications" })).toHaveCount(0)
  await page.keyboard.press("Control+k")
  const dialog = page.getByRole("dialog")
  await dialog.getByRole("textbox").fill("airflow")
  await expect(dialog.getByRole("link", { name: /Apache Airflow/ })).toHaveAttribute("href", "/pipelines")
  await expect(dialog.locator('a[target="_blank"]')).toHaveCount(0)
  r["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  r["/integrations"] = { items: [{ ...airflow, url: "https://airflow.example.test" }] }
  r["/projects/alpha/integrations/airflow/check"] = { dag: "alpha-check", paused: false }
  await page.goto("/applications#airflow")
  await expect(page).toHaveURL(/infrastructure\/connections#airflow$/)
  await expect(page.getByRole("link", { name: "Open Apache Airflow" })).toHaveAttribute("href","https://airflow.example.test")
  await page.goto("/integrations?q=alpha#airflow")
  await expect(page).toHaveURL(/infrastructure\/connections\?q=alpha#airflow$/)
  await page.getByRole("button", { name: "Check connection" }).click()
  await expect(page.getByText(/alpha-check · Reachable/)).toBeVisible()
})

test("both Airflow environments are available to admins before the first project", async ({page}) => {
  const { responses: r } = await mockPortal(page)
  r["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  r["/projects"] = { demo: false, items: [] }
  r["/applications"] = r["/integrations"] = { items: [{ ...airflow, path: null, connections: [],
    launch_urls: {dev: "https://dev.example.test", prod: "https://prod.example.test"} }] }
  await page.goto("/infrastructure/connections?env=prod")
  await expect(page.getByRole("link", { name: "Open Airflow PROD" })).toHaveAttribute("href","https://prod.example.test")
  await expect(page.getByRole("link", { name: "Open Airflow DEV" })).toHaveCount(0)
  await page.goto("/pipelines")
  await expect(page.getByRole("link", { name: "Open Airflow DEV" })).toHaveAttribute("href","https://dev.example.test")
  await page.keyboard.press("Control+k")
  const dialog = page.getByRole("dialog")
  await dialog.getByRole("textbox").fill("airflow prod")
  await expect(dialog.getByRole("link", { name: /Airflow PROD/ })).toHaveAttribute("href","https://prod.example.test")
})
test("owner can check project integrations and open the final mobile resource section", async ({ page }) => {
  const { responses: r } = await mockPortal(page)
  r["/projects/alpha"] = alpha
  r["/auth/session"] = { ...session, user: { ...session.user, roles: { alpha: "owner" } } }
  r["/integrations"] = { items: [airflow] }
  await page.setViewportSize({ width: 360, height: 740 })
  await page.goto("/projects/alpha/resources?section=events")
  await expect(page.getByRole("link", { name: /^events$/i })).toBeInViewport({ ratio: 0.99 })
  await page.getByRole("button", { name: "Manage" }).click()
  await page.getByRole("menuitem", { name: /settings/i }).click()
  await expect(page).toHaveURL(/settings\?section=connections$/)
  await expect(page.getByRole("heading", { name: "Connections" })).toBeVisible()
  await expect(page.getByText("Danger zone")).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Check connection" })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
})
test("directory uses server counts and only requests visible pages", async ({ page }) => {
  const { responses: r, calls } = await mockPortal(page)
  r["/pipelines"] = {
    items: Array.from({ length: 8 }, (_, i) => ({
      project: "alpha",
      dag: "job-" + i,
      environment: "dev",
      health: {
        checked: new Date().toISOString(),
        snapshot: {
          paused: false,
          runs: [{ id: "first", time: new Date().toISOString(), duration: 18, state: "success" }],
        },
      },
    })),
    counts: { "": 1000, Failed: 12 },
    page: 1,
    total: 1000,
    unavailable: [],
  }
  const request = page.waitForRequest(
    (req) => req.url().includes("/pipelines?") && req.url().includes("view=list"),
  )
  await page.goto("/pipelines")
  await request
  await expect(page.getByRole("button", { name: /All pipelines\s*1000/ })).toBeVisible()
  await expect(page.getByText("success",{exact:true})).toHaveCount(8)
  await expect(page.getByText("100% success")).toHaveCount(0)
  expect(calls["/pipelines/summary"]).toBeUndefined()
})
test("uncertain submissions block repeats and Auto controls running task polling", async ({ page }) => {
  const { responses: r, calls } = await mockPortal(page)
  const path = "/projects/alpha/pipelines"
  const runs = path + "/train/runs"
  r["/projects/alpha"] = alpha
  r[path] = { dags: ["train"], can_run: true }
  r[runs] = { runs: [], more: false, paused: false }
  let id = ""
  await page.route("**/api/v1" + runs, async (route) => {
    id = "portal__" + route.request().postDataJSON().request_id
    await route.fulfill({ status: 503, json: { detail: "Lost response" } })
  })
  await page.goto(path)
  await page.getByRole("button", { name: "train dev details" }).click()
  const run = page.getByRole("button", { name: "Run", exact: true })
  await run.click()
  await expect(page.getByText(/Submission unconfirmed/)).toBeVisible()
  await expect(run).toBeDisabled()
  // A retry of the unavailable production catalog must preserve the DEV submission guard.
  const retried = page.waitForResponse((res) => res.url().includes("/alpha/pipelines-prod?"))
  await page.getByRole("button", { name: "Refresh", exact: true }).click()
  await retried
  await expect(page.getByText(/Submission unconfirmed/)).toBeVisible()
  await expect(run).toBeDisabled()
  r[runs] = {
    runs: [{ id, time: new Date().toISOString(), state: "running", duration: 1 }],
    more: false,
    paused: false,
  }
  const tasks = runs + "/" + id + "/tasks"
  r[tasks] = { tasks: [] }
  await page.getByRole("button", { name: "Refresh runs" }).click()
  await page.getByRole("tab",{name:"Tasks"}).click()
  await expect(page.getByText("0 / 0 succeeded")).toBeVisible()
  await page.getByText("Auto", { exact: true }).click()
  await expect(page.getByText(/Submission unconfirmed/)).toHaveCount(0)
  const before = calls[runs]
  await page.waitForTimeout(5500)
  expect(calls[runs]).toBe(before)
  expect(calls[tasks]).toBe(1)
})

test("administrator enables Airflow for a project with selected images", async ({ page }) => {
  const { responses: r } = await mockPortal(page)
  r["/projects/alpha"] = alpha
  r["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  r["/integrations"] = { items: [airflow] }
  const path = "/projects/alpha/integrations/airflow/access"
  const uid = "abc"
  const head = "a".repeat(40)
  r[path] = { dev: { uid, status: "Ready to enable", count: 0 } }
  await page.route("**/api/v1" + path + "/dev", async (route) => {
    if (route.request().method() === "GET") {
      return route.fulfill({
        json: {
          head,
          uid,
          fixed: false,
          images: {
            python: { repository: "example/python", private: false },
            api: { repository: "example/api", private: true },
          },
        },
      })
    }
    expect(route.request().postDataJSON()).toEqual({ uid, head, aliases: ["python"] })
    r[path] = { dev: { uid, status: "Enabled", count: 0 } }
    await route.fulfill({ json: { commit: "abababab" } })
  })
  await page.goto("/projects/alpha/integrations#airflow")
  await expect(page).toHaveURL(/settings\?section=connections#airflow$/)
  await expect(page.getByRole("button", { name: "Connections" })).toHaveAttribute("aria-current", "page")
  await page.getByRole("button", { name: "Enable Development" }).click()
  await expect(page.getByRole("checkbox", { name: /Private/ })).not.toBeChecked()
  await page.getByRole("button", { name: "Confirm Development" }).click()
  await expect(page.getByText("Enabled", { exact: true })).toBeVisible()
})

test("integration checks and launch URLs select the right Airflow instance", async ({ page }) => {
  const { responses: r } = await mockPortal(page)
  r["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  r["/integrations"] = {
    items: [
      {
        ...airflow,
        launch_urls: { dev: "https://dev.example.test", prod: "https://prod.example.test" },
        connections: ["dev", "prod"].map((environment) => ({ ...airflow.connections[0], environment })),
      },
    ],
  }
  r["/projects/alpha/integrations/airflow/check"] = { dag: "alpha-prod", paused: false }
  r["/applications"] = r["/integrations"]
  await page.goto("/infrastructure/connections")
  await expect(page.getByRole("button", { name: "Check connection" })).toHaveCount(2)
  await expect(page.getByRole("link", { name: "Open Airflow PROD" })).toHaveAttribute(
    "href",
    "https://prod.example.test",
  )
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 800 })
    const dev = (await page.getByRole("link", { name: "Open Airflow DEV" }).boundingBox())!
    const prod = (await page.getByRole("link", { name: "Open Airflow PROD" }).boundingBox())!
    expect(dev.y).toEqual(prod.y)
    expect(Math.abs(dev.width - prod.width)).toBeLessThan(1)
    expect(prod.x + prod.width).toBeLessThanOrEqual(width)
  }
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto("/infrastructure")
  await page.getByRole("tab", { name: "Platform services" }).focus()
  await page.keyboard.press("ArrowRight")
  await expect(page.getByRole("tab", { name: "Namespaces" })).toBeFocused()
  await page.keyboard.press("ArrowRight")
  await expect(page.getByRole("tab", { name: "Connections" })).toBeFocused()
  await expect(page).toHaveURL(/infrastructure\/connections$/)
  const check = page.waitForRequest((req) => req.url().includes("/airflow/check?env=prod"))
  await page.getByRole("button", { name: "Check connection" }).last().click()
  await check
  await expect(page.getByText(/alpha-prod · Reachable/)).toBeVisible()
})

test("developers cannot open connection management through direct links", async ({ page }) => {
  const { responses: r, calls } = await mockPortal(page)
  r["/projects/alpha"] = alpha
  r["/auth/session"] = { ...session, user: { ...session.user, admin: false, roles: { alpha: "developer" } } }
  await page.goto("/projects/alpha/settings?section=connections")
  await expect(page).toHaveURL(/projects\/alpha$/)
  await page.goto("/infrastructure/connections")
  await expect(page).toHaveURL("/")
  expect(calls["/integrations"] ?? 0).toBe(0)
})

test("Airflow does not infer permission denial from missing configuration data", async ({ page }) => {
  const { responses: r } = await mockPortal(page)
  r["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  r["/integrations"] = {
    items: [
      {
        ...airflow,
        connections: [
          ...airflow.connections,
          { project: "alpha", environment: "prod", count: 0, status: "Unavailable" },
        ],
      },
    ],
  }
  await page.goto("/infrastructure/connections")
  await expect(page.locator("#airflow")).toContainText("Unavailable")
  await expect(page.locator("#airflow")).not.toContainText("Check access")
})

test("shared connections align pod health and launch actions on desktop and fit mobile", async ({ page }) => {
  const { responses: r } = await mockPortal(page)
  r["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  const services = ["grafana", "argocd", "mlflow", "langfuse", "openmetadata"]
  r["/integrations"] = {
    items: [airflow, ...services.map(id => ({
      id, name: id, category: "Operations", connections: [], status: "Configured", url: "https://" + id + ".example.test",
    }))],
  }
  r["/infrastructure/health"] = {
    status: "live", nodes: [], services: services.map(service=>({ service, namespace: service, status:"Ready" })),
  }
  await page.setViewportSize({width:1440,height:920})
  await page.goto("/infrastructure/connections")
  const row = page.locator("#grafana")
  await expect(row.getByRole("link",{name:/Pods/})).toHaveAttribute("href","/infrastructure/services?service=grafana")
  await expect(page.locator("#openmetadata")).toBeInViewport()
  expect((await row.boundingBox())!.height).toBeLessThan(80)
  await page.setViewportSize({width:360,height:800})
  await expect(row.getByRole("link",{name:"Open grafana"})).toBeVisible()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy()
  await page.getByRole("searchbox",{name:"Search connections"}).fill("grafana")
  await expect(page.locator("#airflow")).toHaveCount(0)
})
