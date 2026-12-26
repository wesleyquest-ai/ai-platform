import { expect, test, type Page } from "@playwright/test"

const session = {
  status: "authenticated",
  user: { id: "user", name: "Member", admin: false, projects: ["alpha"], roles: { alpha: "developer" } },
}
const project = { id: "alpha", name: "Alpha project", namespace: "alpha", status: "Healthy", pod_count: 1 }
const deployment = {
  project: "alpha", service: "api", application: "alpha-api-dev", environment: "dev", namespace: "alpha",
  health: "Healthy", sync: "Synced", ready: 1, desired: 1, images: ["api:v1"], history: [], conditions: [],
}

async function mockPortal(page: Page) {
  const responses: Record<string, unknown> = {
    "/auth/session": session,
    "/projects": { demo: false, items: [project] },
    "/me/projects": {},
    "/overview/usage": { status: "disabled" },
    "/deployments": [deployment],
    "/service-operations": { items: [] },
    "/workspaces/mine": { enabled: true, projects: {} },
  }
  const status: Record<string, number> = {}
  const calls: Record<string, number> = {}
  await page.route("**/api/v1/**", async route => {
    const path = new URL(route.request().url()).pathname.slice("/api/v1".length)
    calls[path] = (calls[path] ?? 0) + 1
    const code = status[path] ?? (path in responses ? 200 : 404)
    await route.fulfill({ status: code, json: code === 200 ? responses[path] : { detail: "Request failed" } })
  })
  return { responses, status, calls }
}

const refresh = (page: Page) => page.getByRole("button", { name: "Refresh", exact: true })
const retry = (page: Page) => page.getByRole("button", { name: "Retry" })

test("overview pauses polling and manual refresh updates all visible summaries", async ({ page }) => {
  await page.clock.install()
  const { calls } = await mockPortal(page)
  await page.goto("/")
  await expect(page.getByText("Recent deployments", { exact: true })).toBeVisible()
  await expect(refresh(page)).toBeEnabled()
  const toggle = page.getByRole("checkbox", { name: "Auto-refresh" })
  await toggle.press("Space")
  await expect(toggle).not.toBeChecked()
  const paths = ["/projects", "/workspaces/mine", "/deployments", "/overview/usage", "/me/projects"]
  const before = paths.map(path => calls[path])
  expect(before.every(Boolean)).toBeTruthy()
  await page.clock.fastForward(31_000)
  await expect.poll(() => calls["/auth/session"]).toBeGreaterThan(1)
  expect(paths.map(path => calls[path])).toEqual(before)
  await refresh(page).click()
  await expect.poll(() => paths.map(path => calls[path])).toEqual(before.map(n => n + 1))
  await toggle.press("Space")
  await expect(toggle).toBeChecked()
  await page.clock.fastForward(31_000)
  await expect.poll(() => calls["/deployments"]).toBe(before[2] + 2)
})

test("temporary failure keeps rows, retry recovers, 403 hides previous data", async ({ page }) => {
  const { status } = await mockPortal(page)
  await page.goto("/projects")
  const row = page.getByRole("link", { name: /Alpha project/ })
  await expect(row).toBeVisible()
  status["/projects"] = 503
  await refresh(page).click()
  await expect(page.getByText(/Refresh failed/)).toBeVisible()
  await expect(row).toBeVisible()
  status["/projects"] = 200
  await retry(page).click()
  await expect(page.getByText(/Refresh failed/)).toHaveCount(0)
  status["/projects"] = 403
  await refresh(page).click()
  await expect(page.getByText("Unable to load data")).toBeVisible()
  await expect(row).toHaveCount(0)
})

test("failed initial load can retry into an empty list", async ({ page }) => {
  const { status, responses } = await mockPortal(page)
  status["/deployments"] = 503
  await page.goto("/deployments")
  await expect(retry(page)).toBeVisible()
  responses["/deployments"] = []
  status["/deployments"] = 200
  await retry(page).click()
  await expect(page.getByText("No service deployments registered yet.")).toBeVisible()
})

test("session check tolerates an outage and stops on unauthorized", async ({ page }) => {
  await page.clock.install()
  const { status, calls } = await mockPortal(page)
  await page.goto("/projects")
  await expect(page.getByRole("link", { name: /Alpha project/ })).toBeVisible()
  status["/auth/session"] = 503
  await page.clock.fastForward(31_000)
  await expect(page.getByText(/Session check failed/)).toBeVisible()
  await expect(page.getByRole("link", { name: /Alpha project/ })).toBeVisible()
  status["/auth/session"] = 401
  await retry(page).click()
  await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible()
  const count = calls["/auth/session"]
  await page.clock.fastForward(61_000)
  expect(calls["/auth/session"]).toBe(count)
})

test("workspaces switch from five seconds to normal polling after startup", async ({ page }) => {
  await page.clock.install()
  const { calls, responses } = await mockPortal(page)
  const item = { id: "one", name: "Notebook", image: "ide", cpu: 1000, memory: 2048, gpu: 0, home: 1, state: "Starting" }
  responses["/workspaces/mine"] = { enabled: true, projects: { alpha: { items: [item], images: [] } } }
  await page.goto("/workspaces")
  await expect(page.getByText("Starting", { exact: true })).toBeVisible()
  item.state = "Running"
  await page.clock.fastForward(5_500)
  await expect(page.getByRole("button", { name: "Open IDE" })).toBeVisible()
  await page.clock.fastForward(5_500)
  expect(calls["/workspaces/mine"]).toBe(2)
  await page.clock.fastForward(25_000)
  await expect.poll(() => calls["/workspaces/mine"]).toBe(3)
})

test("mobile deployment detail closes without reopening on back", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 })
  await mockPortal(page)
  await page.goto("/projects")
  await expect(page.getByRole("link", { name: /Alpha project/ })).toBeVisible()
  await page.goto("/deployments")
  await page.getByRole("button", { name: "api", exact: true }).click()
  await expect(page.getByRole("dialog")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page).toHaveURL(/\/deployments$/)
  await page.goBack()
  await expect(page).toHaveURL(/\/projects$/)
  await expect(page.getByRole("dialog")).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
})

test("missing page chunk triggers one reload, then offers manual recovery", async ({ page }) => {
  await mockPortal(page)
  let failures = 0
  const chunk = /\/assets\/deployments-[^/]+\.js$/
  await page.route(chunk, route => {
    failures++
    return route.fulfill({ status: 404 })
  })
  await page.goto("/deployments")
  await expect(retry(page)).toBeVisible()
  expect(failures).toBe(2)
  await page.unroute(chunk)
  await retry(page).click()
  await expect(page.getByRole("heading", { name: "Deployments", exact: true })).toBeVisible()
})

test("members are redirected before administrator metrics are requested", async ({ page }) => {
  const { calls } = await mockPortal(page)
  await page.goto("/infrastructure/nodes")
  await expect(page.getByRole("heading", { name: "Overview", exact: true })).toBeVisible()
  expect(calls["/infrastructure"]).toBeUndefined()
  expect(calls["/admin/operations"]).toBeUndefined()
})

test("seven-day chart distinguishes missing data from measured zero", async ({ page }) => {
  const { responses } = await mockPortal(page)
  const sample = { cpu_cores: 1, memory_bytes: 1024 ** 3 }
  responses["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  responses["/admin/operations"] = { items: [] }
  responses["/infrastructure"] = { status: "disabled" }
  responses["/overview/usage"] = {
    status: "live", evaluated_at: new Date().toISOString(), allocatable: sample, usage: sample, membership: null,
  }
  const samples = Array.from({ length: 169 }, (_, i) => ({
    time: 1_800_000_000 + i * 3600, cpu: i < 96 ? null : 0, memory: 1024 ** 3,
  }))
  await page.route("**/api/v1/overview/history?window=*", route =>
    route.fulfill({ json: route.request().url().endsWith("=7d") ? samples : [] }))
  await page.goto("/")
  await page.getByRole("button", { name: "7d", exact: true }).click()
  await expect(page.getByText(/73\/169 hourly samples/)).toBeVisible()
  await expect(page.getByText(/96 missing/)).toBeVisible()
  await expect(page.getByText(/169\/169 hourly samples/)).toBeVisible()
  samples.length = 0
  await refresh(page).click()
  await expect(page.getByText(/No measurements for this period/)).toHaveCount(2)
})

test("401 from a data request ends the current session", async ({ page }) => {
  const { status } = await mockPortal(page)
  await page.goto("/projects")
  await expect(page.getByRole("link", { name: /Alpha project/ })).toBeVisible()
  status["/projects"] = 401
  await refresh(page).click()
  await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible()
  await expect(page.getByRole("link", { name: /Alpha project/ })).toHaveCount(0)
})

test("workspace action sends one POST and shows validation details without retrying", async ({ page }) => {
  const { responses } = await mockPortal(page)
  const item = { id: "one", name: "Notebook", image: "ide", cpu: 1000, memory: 2048, gpu: 0, home: 1, state: "Stopped" }
  responses["/workspaces/mine"] = { enabled: true, projects: { alpha: { items: [item], images: [] } } }
  const methods: string[] = []
  await page.route("**/api/v1/projects/alpha/workspaces/one/start", route => {
    methods.push(route.request().method())
    return route.fulfill({ status: 422, json: { detail: [{ loc: ["body", "cpu"], msg: "Quota exceeded" }] } })
  })
  await page.goto("/workspaces")
  await page.getByRole("button", { name: "Start", exact: true }).click()
  await expect(page.getByRole("alert")).toContainText("cpu · Quota exceeded")
  expect(methods).toEqual(["POST"])
})

const inventory = { images: ["python"], items: [] }
const alpha = {
  ...project, demo: false, native_workspaces: true, pods: [],
  quotas: [{ name: "project-capacity", entries: [
    { resource: "requests.cpu", hard: "2", used: "500m" },
    { resource: "requests.memory", hard: "8Gi", used: "1Gi" },
    { resource: "requests.storage", hard: "100Gi", used: "20Gi" },
  ] }],
}

test("member can start creation from home and see quota and placement separately", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/workspaces/mine"] = { enabled: true, projects: { alpha: inventory } }
  responses["/projects/alpha"] = alpha
  responses["/projects/alpha/workspaces"] = inventory
  responses["/projects/alpha/workspaces/capacity"] = { fits: false }
  await page.goto("/")
  await expect(page.getByText("Welcome back, Member")).toBeVisible()
  await expect(page.getByText("Register service")).toHaveCount(0)
  await page.setViewportSize({ width: 320, height: 780 })
  await page.getByRole("link", { name: "New workspace" }).click()
  await expect(page.getByText(/No single node currently/)).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
  await expect(page.getByRole("button", { name: /Medium/ })).toBeDisabled()
  await page.getByRole("button", { name: /Custom/ }).click()
  await page.getByLabel("CPU (cores)").fill("2")
  const submit = page.getByRole("button", { name: "Create workspace" })
  await expect(submit).toBeDisabled()
  responses["/projects/alpha/workspaces/capacity"] = { fits: true }
  await page.getByLabel("CPU (cores)").fill("1.5")
  await expect(page.getByText(/appear to fit on one node/)).toBeVisible()
  await expect(submit).toBeEnabled()
  await page.getByLabel("Home (GiB)").fill("81")
  await expect(submit).toBeDisabled()
  await page.getByLabel("Home (GiB)").fill("80")
  await page.getByPlaceholder("model-research").fill("demo")
  const submitted = page.waitForRequest(req => req.method() === "POST" && req.url().endsWith("/workspaces"))
  await submit.click()
  expect((await submitted).postDataJSON()).toEqual({ name: "demo", image: "python", cpu: 1500, memory: 1024, home: 80, gpu: 0 })
})

test("workspace troubleshooting keeps technical reasons and fits mobile", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  const { responses } = await mockPortal(page)
  responses["/workspaces/mine"] = { enabled: true, projects: { alpha: {
    images: ["python"], items: [{ id: "w", name: "Training", image: "python", cpu: 500, memory: 1024,
      home: 10, gpu: 0, state: "Starting", pods: [{ phase: "Pending", reason: "Unschedulable", causes: ["memory"] }] }],
  } } }
  await page.goto("/workspaces")
  await expect(page.getByText(/scheduler reported insufficient memory/)).toBeVisible()
  await page.getByText("Technical details").click()
  await expect(page.getByText("Unschedulable")).toBeVisible()
  await expect(page.getByRole("link", { name: "Troubleshoot" })).toHaveAttribute("href", /section=events/)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
})

test("project quota and owner service registration are accessible from the project", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/auth/session"] = { ...session, user: { ...session.user, roles: { alpha: "owner" } } }
  responses["/projects/alpha"] = alpha
  responses["/projects/alpha/production"] = { configured: false }
  responses["/projects/alpha/workspaces"] = inventory
  await page.goto("/projects/alpha")
  await expect(page.getByText("1.5 cores available")).toBeVisible()
  await expect(page.getByText("80 GiB available")).toBeVisible()
  await page.goto("/deployments")
  await page.getByRole("link", { name: "Register service" }).click()
  await expect(page.getByRole("dialog")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await expect(page).toHaveURL(/\/projects\/alpha\/deployments$/)
})

test("personal project cards prioritize favorites and distinguish usage from limits", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/projects"] = { demo: false, items: [project, { ...project, name: "Beta project", id: "beta" }] }
  responses["/me/projects"] = { beta: { favorite: true } }
  const sample = { cpu_cores: 1, memory_bytes: 1024 ** 3 }
  responses["/overview/usage"] = {
    status: "live", evaluated_at: new Date().toISOString(), membership: null,
    projects: { beta: { usage: sample, limits: { cpu_cores: 4, memory_bytes: 8 * 1024 ** 3 } } },
  }
  await page.goto("/")
  const cards = page.getByRole("region", { name: "My projects" })
  await expect(cards.getByRole("link", { name: /project Healthy/ }).first()).toContainText("Beta project")
  await expect(cards.getByText("1 core / 4 cores")).toBeVisible()
  await expect(cards.getByText("1 GiB / 8 GiB")).toBeVisible()
})
