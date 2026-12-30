import { expect, test, type Page } from "@playwright/test"
import { mockPortal, session, project, inventory, deployment } from "./portal-fixture"
const refresh = (page: Page) => page.getByRole("button", { name: "Refresh", exact: true })
const retry = (page: Page) => page.getByRole("button", { name: "Retry" })

test("overview pauses polling and manual refresh updates all visible summaries", async ({ page }) => {
  await page.clock.install()
  const { calls } = await mockPortal(page)
  await page.goto("/")
  await expect(page.getByRole("heading",{name:"My projects"})).toBeVisible()
  await expect(page.getByText("Recent deployments", { exact: true })).toHaveCount(0)
  await expect(refresh(page)).toBeEnabled()
  const toggle = page.getByRole("checkbox", { name: "Auto-refresh" })
  await toggle.press("Space")
  await expect(toggle).not.toBeChecked()
  const paths = ["/projects", "/workspaces/mine", "/deployments", "/overview/usage", "/me/projects"]
  const before = paths.map((path) => calls[path])
  expect(before.every(Boolean)).toBeTruthy()
  await page.clock.fastForward(31_000)
  await expect.poll(() => calls["/auth/session"]).toBeGreaterThan(1)
  expect(paths.map((path) => calls[path])).toEqual(before)
  await refresh(page).click()
  await expect.poll(() => paths.map((path) => calls[path])).toEqual(before.map((n) => n + 1))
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
  await expect(page.getByText("Access denied", {exact:true})).toBeVisible()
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
  await expect(page).toHaveURL(/\/api\/v1\/auth\/login\?returnTo=%2Fprojects&auto=1$/)
  expect(calls["/auth/login"]).toBe(1)
  const count = calls["/auth/session"]
  await page.clock.fastForward(61_000)
  expect(calls["/auth/session"]).toBe(count)
})

test("missing page chunk triggers one reload, then offers manual recovery", async ({ page }) => {
  await mockPortal(page)
  let failures = 0
  const chunk = /\/assets\/deployments-[^/]+\.js$/
  await page.route(chunk, (route) => {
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
  responses["/infrastructure"] = { status: "live", nodes:[],usage_groups:[],usage:sample,allocatable:sample }
  responses["/overview/usage"] = {
    status: "live",
    evaluated_at: new Date().toISOString(),
    allocatable: sample,
    usage: sample,
    membership: null,
  }
  const samples = Array.from({ length: 169 }, (_, i) => ({
    time: 1_800_000_000 + i * 3600,
    cpu: i < 96 ? null : 0,
    memory: 1024 ** 3,
  }))
  await page.route("**/api/v1/overview/history?window=*", (route) =>
    route.fulfill({ json: route.request().url().endsWith("=7d") ? samples : [] }),
  )
  await page.goto("/")
  await expect(page.getByText("Cluster usage history")).toHaveCount(0)
  await page.goto("/infrastructure")
  await page.getByRole("button", { name: "7d", exact: true }).click()
  await expect(page).toHaveURL(/window=7d/)
  await page.reload()
  await expect(page.getByText(/73\/169 hourly samples/)).toBeVisible()
  await expect(page.getByText(/96 missing/)).toBeVisible()
  await expect(page.getByText(/169\/169 hourly samples/)).toBeVisible()
  samples.length = 0
  await refresh(page).click()
  await expect(page.getByText(/No measurements for this period/)).toHaveCount(2)
})

test("401 from a data request ends the current session", async ({ page }) => {
  const { status, calls } = await mockPortal(page)
  await page.goto("/projects")
  await expect(page.getByRole("link", { name: /Alpha project/ })).toBeVisible()
  status["/projects"] = 401
  await refresh(page).click()
  await expect(page).toHaveURL(/\/api\/v1\/auth\/login\?returnTo=%2Fprojects&auto=1$/)
  expect(calls["/auth/login"]).toBe(1)
  await expect(page.getByRole("link", { name: /Alpha project/ })).toHaveCount(0)
})

test("theme text, control borders and resource bars keep sufficient contrast", async ({ page }) => {
  await mockPortal(page)
  await page.goto("/projects")
  await expect(page.getByRole("searchbox")).toBeVisible()
  for (const mode of ["light", "dark"]) {
    if (mode === "dark") await page.getByLabel("Switch to dark mode").click()
    const ratios = await page.evaluate(() => {
      const style = getComputedStyle(document.documentElement)
      const context = document.createElement("canvas").getContext("2d")!
      function luminance(token: string) {
        context.fillStyle = style.getPropertyValue("--" + token)
        context.fillRect(0, 0, 1, 1)
        const [r, g, b] = Array.from(context.getImageData(0, 0, 1, 1).data, (channel) => {
          const value = channel / 255
          return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
        })
        return 0.2126 * r + 0.7152 * g + 0.0722 * b
      }
      function pair(fg: string, bg: string, minimum = 4.5) {
        const a = luminance(fg),
          b = luminance(bg)
        return { fg, bg, minimum, ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) }
      }
      return [
        pair("foreground", "background"),
        pair("muted-foreground", "card"),
        pair("primary", "card"),
        pair("sidebar-foreground", "sidebar"),
        pair("sidebar-accent-foreground", "sidebar-accent"),
        pair("muted-foreground", "background"),
        pair("primary-foreground", "primary"),
        pair("destructive-foreground", "destructive"),
        pair("input", "card", 3),
        pair("input", "background", 3),
        ...["success", "info", "processing", "warning", "destructive"].map((key) => pair(key, key + "-subtle")),
        ...["success", "info", "processing", "warning", "destructive"].map((key) => pair(key, "card", 3)),
        ...["cpu", "memory", "storage", "gpu", "pods"].map((key) => pair("resource-" + key, "muted", 3)),
        ...["platform", "projects", "system", "other"].map((key) => pair("group-" + key, "card", 3)),
      ]
    })
    for (const { fg, bg, minimum, ratio } of ratios) {
      expect(ratio, mode + " " + fg + " on " + bg).toBeGreaterThanOrEqual(minimum)
    }
  }
})

test("overview resumes the last IDE by user and project and falls back after removal", async ({ page }) => {
  const { responses } = await mockPortal(page)
  const user = { ...session.user, projects: ["alpha", "beta"], roles: { alpha: "developer", beta: "owner" } }
  responses["/auth/session"] = { ...session, user }
  responses["/projects"] = { demo: false, items: [project, { ...project, id: "beta", name: "Beta" }] }
  const item = { id: "one", name: "training", state: "Running", image: "python", cpu: 500, memory: 1024, home: 10 }
  const beta = { ...inventory, items: [{ ...item, name: "notebook" }] }
  responses["/workspaces/mine"] = { enabled: true, projects: { alpha: { ...inventory, items: [item] }, beta } }
  await page.route("**/api/v1/projects/beta/workspaces/one/access/open", (route) =>
    route.fulfill({ json: { url: "/mock-ide", ticket: "mock" } }),
  )
  await page.route("**/mock-ide", (route) => route.fulfill({ body: "IDE" }))
  await page.goto("/workspaces")
  await page.getByRole("button", { name: "Open IDE" }).last().click()
  await page.waitForURL("**/mock-ide")
  beta.items[0].state = "Stopped"
  await page.goto("/")
  const summary = page.getByRole("region", { name: "Personal workspaces" })
  await expect(summary.getByText("Recent workspace")).toBeVisible()
  await expect(summary.getByText("notebook")).toBeVisible()
  await expect(summary.getByRole("button", { name: "Start workspace" })).toBeVisible()
  await expect(summary.getByRole("link", { name: "Register service" })).toHaveAttribute(
    "href",
    "/projects/beta/deployments?create=service",
  )
  await page.setViewportSize({ width: 320, height: 760 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
  responses["/auth/session"] = { ...session, user: { ...user, id: "another-user" } }
  await page.reload()
  await expect(summary.getByText("training")).toBeVisible()
  responses["/auth/session"] = { ...session, user }
  beta.items = []
  await page.reload()
  await expect(summary.getByRole("button", { name: "Open IDE" })).toBeVisible()
  await expect(summary.getByText("Recent workspace")).toHaveCount(0)
})

test("overview links to failing releases and measured limits only while affected", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/deployments"] = [{ ...deployment, operation: "Failed" }]
  const usage = { cpu_cores: 2, memory_bytes: null }
  responses["/overview/usage"] = {
    status: "live",
    membership: null,
    evaluated_at: new Date().toISOString(),
    projects: { alpha: { usage, limits: { cpu_cores: 2, memory_bytes: 0 } } },
  }
  await page.goto("/")
  const alerts = page.getByRole("region", { name: "Needs attention" })
  await expect(alerts.getByRole("link", { name: /Last sync failed/ })).toHaveAttribute(
    "href",
    "/deployments?env=dev&release=alpha-api-dev",
  )
  await expect(alerts.getByRole("link", { name: /CPU at limit/ })).toHaveAttribute(
    "href",
    "/projects/alpha/resources?env=dev",
  )
  responses["/deployments"] = [deployment]
  usage.cpu_cores = 1
  await refresh(page).click()
  await expect(alerts).toHaveCount(0)
})

test("overview explains missing access without offering unavailable actions", async ({ page }) => {
  const { responses, calls } = await mockPortal(page)
  responses["/projects"] = { demo: false, items: [] }
  await page.goto("/")
  await expect(page.getByText(/Ask a project owner/)).toBeVisible()
  await expect(page.getByText("New workspace")).toHaveCount(0)
  await expect(page.getByText("Recent deployments")).toHaveCount(0)
  expect(calls["/workspaces/mine"]).toBeUndefined()
  responses["/auth/session"] = { ...session, user: { ...session.user, roles: { alpha: "viewer" } } }
  responses["/projects"] = { demo: false, items: [project] }
  await page.reload()
  await expect(page.getByRole("region", { name: "My projects" })).toBeVisible()
  await expect(page.getByText("Quick actions")).toHaveCount(0)
  expect(calls["/workspaces/mine"]).toBeUndefined()
})
