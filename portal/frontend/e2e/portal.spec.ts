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
    "/activity": { items: [] },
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
  responses["/projects/alpha/storage-usage"] = { used: { one: 2 ** 31 } }
  await page.goto("/workspaces")
  await expect(page.getByText("Starting", { exact: true })).toBeVisible()
  await expect(page.getByRole("columnheader",{name:"Home requested"})).toBeVisible()
  await expect(page.getByRole("cell",{name:"1 GiB",exact:true})).toBeVisible()
  await expect(page.getByRole("columnheader",{name:"Home used"})).toBeVisible()
  await expect(page.getByRole("row").filter({hasText:"Notebook"}).locator("td").nth(5)).toHaveText("2 GiB")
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
  await expect(page.getByRole("region",{name:"Deployment details"})).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page).toHaveURL(/\/deployments$/)
  await page.goBack()
  await expect(page).toHaveURL(/\/projects$/)
  await expect(page.getByRole("region",{name:"Deployment details"})).toHaveCount(0)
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

test("project table retains the page across refresh and resets it on search", async ({ page }) => {
  const { responses, calls } = await mockPortal(page)
  const items = Array.from({ length: 12 }, (_, i) => ({ ...project, name: "Project " + i, id: "p-" + i }))
  responses["/projects"] = { demo: false, items }
  await page.goto("/projects")
  const header = page.getByRole("columnheader", { name: "Project", exact: true })
  await header.getByRole("button").click()
  await expect(header).toHaveAttribute("aria-sort", "ascending")
  await page.getByRole("button", { name: "Next page" }).click()
  await expect(page.getByText("11–12 of 12")).toBeVisible()
  const before = calls["/projects"]
  responses["/projects"] = { demo: false, items: [...items, { ...project, name: "Project 12" }] }
  await refresh(page).click()
  await expect.poll(() => calls["/projects"]).toBeGreaterThan(before)
  await expect(page.getByText("11–13 of 13")).toBeVisible()
  const search = page.getByRole("searchbox")
  await search.fill("Project 11")
  await expect(page.getByText("1–1 of 1")).toBeVisible()
  await page.getByRole("button", { name: "Clear search projects" }).click()
  await expect(search).toBeFocused()
  await page.getByRole("button", { name: "Columns" }).click()
  await page.getByRole("menuitemcheckbox", { name: "Members" }).click()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("columnheader", { name: "Members" })).toHaveCount(0)
  await page.getByRole("combobox", { name: "Rows per page" }).click()
  await page.getByRole("option", { name: "25" }).click()
  await expect(page.getByText("1–13 of 13")).toBeVisible()
  await page.setViewportSize({ width: 320, height: 760 })
  await expect(page.getByRole("button", { name: "Columns" })).toBeHidden()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
})

test("quota bars distinguish CPU, memory and storage in both themes", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/projects/alpha"] = alpha
  responses["/projects/alpha/production"] = { configured: false }
  responses["/projects/alpha/workspaces"] = inventory
  await page.goto("/projects/alpha")
  const bars = page.getByRole("progressbar", { name: /^Development (CPU|Memory|Storage) allocated$/ })
  await expect(bars).toHaveCount(3)
  const colors = () => bars.evaluateAll(elements => elements.map(el => getComputedStyle(el).color))
  const light = await colors()
  expect(new Set(light).size).toBe(3)
  await page.getByLabel("Switch to dark mode").click()
  await expect.poll(colors).not.toEqual(light)
  expect(new Set(await colors()).size).toBe(3)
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
        const [r, g, b] = Array.from(context.getImageData(0, 0, 1, 1).data, channel => {
          const value = channel / 255
          return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
        })
        return 0.2126 * r + 0.7152 * g + 0.0722 * b
      }
      function pair(fg: string, bg: string, minimum = 4.5) {
        const a = luminance(fg), b = luminance(bg)
        return { fg, bg, minimum, ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) }
      }
      return [
        pair("foreground", "background"), pair("muted-foreground", "card"), pair("primary", "card"),
        pair("sidebar-foreground", "sidebar"), pair("sidebar-accent-foreground", "sidebar-accent"),
        pair("muted-foreground", "background"), pair("primary-foreground", "primary"), pair("destructive-foreground", "destructive"),
        pair("input", "card", 3), pair("input", "background", 3),
        ...["success", "info", "processing", "warning", "destructive"].map(key => pair(key, key + "-subtle")),
        ...["success", "info", "processing", "warning", "destructive"].map(key => pair(key, "card", 3)),
        ...["cpu", "memory", "storage", "gpu", "pods"].map(key => pair("resource-" + key, "muted", 3)),
        ...["platform", "projects", "system", "other"].map(key => pair("group-" + key, "card", 3)),
        pair("allocation-overhead", "card", 3),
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
  await page.route("**/api/v1/projects/beta/workspaces/one/access/open", route =>
    route.fulfill({ json: { url: "/mock-ide", ticket: "mock" } }))
  await page.route("**/mock-ide", route => route.fulfill({ body: "IDE" }))
  await page.goto("/workspaces")
  await page.getByRole("button", { name: "Open IDE" }).last().click()
  await page.waitForURL("**/mock-ide")
  beta.items[0].state = "Stopped"
  await page.goto("/")
  const summary = page.getByRole("region", { name: "Personal workspaces" })
  await expect(summary.getByText("Recent workspace")).toBeVisible()
  await expect(summary.getByText("notebook")).toBeVisible()
  await expect(summary.getByRole("button", { name: "Start workspace" })).toBeVisible()
  await expect(summary.getByRole("link", { name: "Register service" })).toHaveAttribute("href", "/projects/beta/deployments?create=service")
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
    status: "live", membership: null, evaluated_at: new Date().toISOString(),
    projects: { alpha: { usage, limits: { cpu_cores: 2, memory_bytes: 0 } } },
  }
  await page.goto("/")
  const alerts = page.getByRole("region", { name: "Needs attention" })
  await expect(alerts.getByRole("link", { name: /Last sync failed/ })).toHaveAttribute("href", "/deployments?env=dev&release=alpha-api-dev")
  await expect(alerts.getByRole("link", { name: /CPU at limit/ })).toHaveAttribute("href", "/projects/alpha/resources?env=dev")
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

test("administrator overview links pressure on a ready node to Nodes", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/auth/session"] = { ...session, user: { ...session.user, admin: true, roles: {} } }
  responses["/admin/operations"] = { items: [] }
  responses["/infrastructure"] = {
    status: "live", nodes: [{ ready: true, memory_pressure: true }], usage_groups: [],
  }
  await page.goto("/")
  const cluster = page.getByRole("region", { name: "Cluster overview" })
  const nodes = cluster.getByRole("link", { name: /Memory pressure/ })
  await expect(nodes).toHaveAttribute("href", "/infrastructure/nodes")
  await expect(nodes).toContainText("1 / 1 nodes ready")
})

test("registration uses the active repository, keeps the chosen tag and resets across environments", async ({page})=>{
  const {responses}=await mockPortal(page)
  responses["/auth/session"]={...session,user:{...session.user,roles:{alpha:"owner"}}}
  responses["/projects/alpha"]={...alpha,production:true}
  responses["/projects/alpha/production"]={configured:true,namespace:"alpha-prod",status:"Healthy"}
  const dev="/projects/alpha/services/dev"
  const prod="/projects/alpha/services/prod"
  const repo="registry.example.org/team/demo"
  const digest="sha256:"+"a".repeat(64)
  responses[dev+"/repositories"]={scope:repo,items:[repo],available:true,next:null}
  responses[dev+"/versions"]={items:[{digest,tags:["latest","v1"]}],next:null}
  responses[prod+"/repositories"]={scope:"private.example.org/team/",items:["private.example.org/team/api"],available:true,next:null}
  responses[prod+"/versions"]={items:[{digest,tags:["stable"]}],next:null}
  await page.setViewportSize({width:360,height:780})
  await page.goto("/projects/alpha/deployments?create=service")
  await expect(page.getByText(repo,{exact:true})).toBeVisible()
  await page.getByRole("button",{name:/^v1/}).click()
  await expect(page.getByText("Selected tag · v1")).toBeVisible()
  await expect(page.getByLabel("New image digest")).toHaveValue(digest)
  const git = page.getByLabel(/Git repository/)
  await expect(git).toBeHidden()
  await page.getByText("Git repository, variables & secrets",{exact:true}).click()
  await expect(git).toBeVisible()
  expect(await page.getByRole("dialog").evaluate(el=>el.scrollWidth <= el.clientWidth)).toBeTruthy()
  await page.getByRole("combobox",{name:"Environment",exact:true}).last().click()
  await page.getByRole("option",{name:"Production"}).click()
  await expect(page.getByLabel("New image digest")).toHaveCount(0)
  await page.getByRole("button",{name:/Choose image repository/}).click()
  await page.getByRole("option",{name:"private.example.org/team/api"}).click()
  await expect(page.getByRole("button",{name:/^stable/})).toBeVisible()
  await expect(page.getByLabel("New image digest")).toHaveValue("")
})

test("registration accepts a relative path when catalog access is denied", async ({page})=>{
  const {responses}=await mockPortal(page)
  responses["/auth/session"]={...session,user:{...session.user,roles:{alpha:"owner"}}}
  responses["/projects/alpha"]=alpha
  responses["/projects/alpha/production"]={configured:false}
  responses["/projects/alpha/services/dev/repositories"]={scope:"registry.example.org/team/",items:[],available:false,next:null}
  responses["/projects/alpha/services/dev/versions"]={items:[],next:null}
  await page.goto("/projects/alpha/deployments?create=service")
  await page.getByLabel("Repository path").fill("nested/api")
  const request=page.waitForRequest(req=>req.url().includes("/versions?"))
  await page.getByRole("button",{name:"Browse versions"}).click()
  expect(new URL((await request).url()).searchParams.get("repository")).toBe("registry.example.org/team/nested/api")
  await page.getByLabel("New image digest").fill("sha256:"+"a".repeat(64))
  await page.getByLabel("Repository path").fill("nested/other")
  await expect(page.getByLabel("New image digest")).toHaveValue("")
})

test("infrastructure separates resource and group colors and clears resolved warnings", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  responses["/admin/operations"] = { items: [] }
  const compute = (cpu: number, memory: number) => ({ cpu_cores: cpu, memory_bytes: memory * 2 ** 30 })
  const cluster = {
    status: "live", metrics_available: true, evaluated_at: new Date().toISOString(),
    capacity: compute(10, 20), allocatable: compute(10, 20), usage: compute(4, 8), requests: compute(8.5, 20),
    nodes: [{ name: "node-1", ready: true, disk_pressure: true }], pending_pods: 2,
    usage_groups: ["platform", "projects", "system", "other"].map(name => ({
      name, usage: compute(1, 2), namespaces: [],
    })),
  }
  responses["/infrastructure"] = cluster
  responses["/infrastructure/storage"] = {capacity_bytes:1000,available_bytes:80}
  await page.goto("/infrastructure")
  await expect(page.getByText(/Less than 10% of NFS/)).toBeVisible()
  const panel = page.getByRole("tabpanel")
  const pending = panel.locator("dl > div").filter({ hasText: "Pending pods" })
  const pressure = panel.getByRole("link", { name: /pressure needs attention/ })
  await expect(pressure).toHaveAttribute("href", "/infrastructure/nodes")
  await expect(pending.locator("svg")).toBeVisible()
  const progress = panel.getByRole("progressbar", { name: /Requests/ })
  await expect(progress).toHaveCount(2)
  const stacks = panel.locator(".stacked-bar")
  await expect(stacks).toHaveCount(2)
  for (const theme of ["light", "dark"]) {
    if (theme === "dark") await page.getByLabel("Switch to dark mode").click()
    const resources = await progress.evaluateAll(bars => bars.map(bar => getComputedStyle(bar).color))
    await expect(progress.first()).toHaveCSS("height", "8px")
    const segments = stacks.first().getByRole("link")
    const colors = await segments.evaluateAll(links => links.map(link => getComputedStyle(link).backgroundColor))
    expect(new Set([...resources, ...colors]).size).toBe(6)
    expect(await stacks.last().getByRole("link").evaluateAll(links =>
      links.map(link => getComputedStyle(link).backgroundColor))).toEqual(colors)
    expect(await segments.nth(1).evaluate(el => getComputedStyle(el, "::before").width)).toBe("2px")
    await expect(panel.getByText("85%", { exact: true })).toHaveClass(/text-warning/)
    await expect(panel.getByText("100%", { exact: true })).toHaveClass(/text-destructive/)
  }
  cluster.nodes[0].disk_pressure = false
  cluster.pending_pods = 0
  responses["/infrastructure/storage"] = {capacity_bytes:1000,available_bytes:100}
  await refresh(page).click()
  await expect(pending.locator("dd")).toHaveText("0")
  await expect(page.getByText(/Less than 10% of NFS/)).toHaveCount(0)
  await expect(pressure).toHaveCount(0)
  await expect(pending.locator("svg")).toHaveCount(0)
  await page.setViewportSize({ width: 360, height: 780 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
  await stacks.first().getByRole("link", { name: /Projects/ }).click()
  await expect(page).toHaveURL(/infrastructure\/namespaces\?group=projects/)
})

test("deployment triage opens production and requests previous logs for the affected pod", async ({page}) => {
  const { responses } = await mockPortal(page)
  responses["/auth/session"] = { ...session, user: { ...session.user, roles: { alpha: "owner" } } }
  const dev = { ...deployment, managed: true, production_configured: true }
  const prod = {
    ...dev, application: "alpha-api-prod", environment: "prod", health: "Degraded", ready: 1, desired: 2,
    rollout: { updated: 2, available: 1, issues: [], events: [], replicas: [], pods: [
      { name: "pod-a", is_ready: true }, { name: "pod-b", is_ready: false, reason: "CrashLoopBackOff", restarts: 3 },
    ] },
  }
  responses["/deployments"] = [{...deployment, service: "other", application: "other-dev"}, dev, prod]
  responses["/projects/alpha/pods/pod-b/logs"] = { containers: ["app"], container: "app", text: "Crash report" }
  await page.goto("/deployments")
  const row = page.getByRole("row").nth(1)
  await expect(row).toContainText("Degraded · 1/2 ready")
  await expect(row.getByText("Promote")).toHaveCount(0)
  await row.getByRole("button", { name: "Inspect" }).click()
  await expect(page).toHaveURL(/release=alpha-api-prod/)
  const dialog = page.getByRole("region",{name:"Deployment details"})
  const request = page.waitForRequest(req => req.url().includes("/pods/pod-b/logs?"))
  await dialog.getByRole("button", { name: "Previous logs" }).click()
  const params = new URL((await request).url()).searchParams
  expect(params.get("previous")).toBe("true")
  expect(params.get("environment")).toBe("prod")
  await expect(dialog.getByText("Crash report")).toBeVisible()
  await dialog.getByRole("button", { name: "More" }).click()
  await page.getByRole("menuitem", { name: "Details" }).click()
  await expect(dialog.getByText("alpha-api-prod", { exact: true })).toBeVisible()
})

test("deployment filters distinguish hidden environments and preserve read-only access on mobile", async ({page}) => {
  const { responses } = await mockPortal(page)
  responses["/auth/session"] = { ...session, user: { ...session.user, roles: { alpha: "viewer" } } }
  responses["/deployments"] = [deployment, { ...deployment, environment: "prod", application: "api-prod", operation: "Failed" },
    { ...deployment, service: "worker", application: "worker-dev", ready: 0 }]
  await page.setViewportSize({width:320,height:740})
  await page.goto("/deployments")
  await page.getByRole("button", { name: /Needs attention/ }).click()
  await expect(page.getByText("Filtered out")).toHaveCount(1)
  await expect(page.getByText("Not deployed")).toHaveCount(1)
  await expect(page.getByText("Last sync failed")).toBeVisible()
  await expect(page.getByText("2 services · 2 deployments")).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
  await page.getByRole("button", {name:"api", exact:true}).click()
  const dialog = page.getByRole("region",{name:"Deployment details"})
  await expect(dialog.getByRole("tab", { name:"Overview" })).toBeVisible()
  await expect(dialog.getByRole("tab", { name:/Settings|Deploy|Logs/ })).toHaveCount(0)
  await dialog.getByRole("button", {name:"View events"}).click()
  await expect(dialog.getByText("No recent events available.")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page).toHaveURL(/status=attention$/)
  await page.getByRole("button",{name:"Clear filters"}).click()
  await expect(page.getByText("2 services · 3 deployments")).toBeVisible()
  await page.getByRole("link", {name:"Deployment activity"}).click()
  await expect(page).toHaveURL(/activity.*resource=deployment/)
  await expect(page.getByText("No matching operations.")).toBeVisible()
})

test("portal search opens an authorized service and hides admin destinations", async ({page}) => {
  const { responses } = await mockPortal(page)
  responses["/deployments"] = [{...deployment, history:[
    {revision:"rev-two", deployed:"2026-01-02T10:00:00Z"},
    {revision:"rev-one", deployed:"2026-01-01T10:00:00Z"},
  ]}]
  await page.goto("/projects")
  await expect(page.getByRole("button", {name:"Search portal"})).toBeVisible()
  await page.keyboard.press("Control+k")
  const dialog = page.getByRole("dialog")
  await expect(dialog.getByText("Infrastructure")).toHaveCount(0)
  await dialog.getByRole("textbox").fill("api")
  await expect(dialog.getByRole("link",{name:/api.*alpha/})).toBeVisible()
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(/deployments\?release=alpha-api-dev/)
  const detail = page.getByRole("region",{name:"Deployment details"})
  await detail.getByRole("button",{name:"Image & history"}).click()
  await expect(detail.getByText("Latest · Revision changed")).toBeVisible()
  await expect(detail.getByText("rev-one")).toBeVisible()
})

test("workspace filters, disk measurements and personal display preference", async ({page}) => {
  const {responses,calls} = await mockPortal(page)
  const item = {name:"studio", id:"w", state:"Running", home:10, cpu:1000, memory:2048, image:"ide"}
  responses["/workspaces/mine"] = {enabled:true,projects:{alpha:{images:["ide"],items:[
    item, {...item,name:"blocked", id:"b",state:"Starting",pods:[{reason:"Unschedulable",phase:"Pending"}]},
  ]}}}
  responses["/projects/alpha/storage-usage"] = {used:{w:0}}
  await page.goto("/workspaces")
  await expect(page.getByText("0 B")).toBeVisible()
  await page.getByRole("button",{name:/Issues 1/}).click()
  await expect(page.getByText("studio")).toHaveCount(0)
  await expect(page.getByText("Troubleshoot")).toBeVisible()
  await page.getByRole("button",{name:"Hide resources"}).click()
  await page.reload()
  await expect(page.getByRole("button",{name:"Show resources"})).toBeVisible()
  await expect(page.getByText("Home used")).toHaveCount(0)
  expect(calls["/projects/alpha/storage-usage"]).toBe(1)
})

test("project preset keeps the reviewed quota and allows customization", async ({page}) => {
  const {responses} = await mockPortal(page)
  responses["/auth/session"] = {...session,user:{...session.user,admin:true}}
  responses["/admin/operations"] = {items:[]}
  responses["/admin/projects"] = {enabled:true, projects:{}}
  responses["/admin/resource-pool"] = {cpuMillis:0,memoryMiB:0}
  responses["/admin/projects/quota-defaults"] = {cpuRequestMillis:100,cpuLimitMillis:100,
    memoryRequestMiB:128,memoryLimitMiB:128, defaultStorageGi:10,defaultClaims:5}
  const allocatable = {cpu_cores:8,memory_bytes:16*2**30}
  responses["/infrastructure"] = {status:"live",nodes:[{name:"worker",ready:true,cordoned:false,allocatable,capacity:allocatable,requests:{cpu_cores:1,memory_bytes:0}}]}
  await page.goto("/projects/new")
  await page.getByLabel("Project ID",{exact:true}).fill("project-test")
  await page.getByLabel("Display name").fill("Test")
  await page.getByText(/Node capacity/).click()
  await expect(page.getByText(/Most CPU left/)).toContainText("7 cores")
  await page.getByRole("button",{name:/Medium/}).click()
  await page.getByRole("button",{name:/Custom/}).click()
  await expect(page.getByLabel("CPU requests (cores)",{exact:true})).toHaveValue("2")
  await page.getByRole("button",{name:/Small/}).click()
  await expect(page.getByLabel("CPU requests (cores)",{exact:true})).toHaveCount(0)
  await page.getByRole("button",{name:"Review project"}).click()
  await expect(page.getByText("CPU (cores)").locator("..")).toContainText("1 / 1")
  await expect(page.getByRole("button",{name:"Create project"})).toBeEnabled()
})

test("only visible project groups request disk measurements", async ({page}) => {
  const {responses,calls} = await mockPortal(page)
  const projects = Object.fromEntries(Array.from({length:9},(_,i) => {
    const id = "project-" + i
    responses["/projects/"+id+"/storage-usage"] = {}
    return [id,{images:["ide"],items:[{id:"one",name:"IDE "+i,home:5,cpu:500,memory:512,image:"ide",state:"Stopped"}]}]
  }))
  responses["/workspaces/mine"] = {enabled:true,projects}
  await page.goto("/workspaces")
  await expect(page.getByRole("button",{name:"Actions for IDE 7"})).toBeVisible()
  expect(calls["/projects/project-8/storage-usage"]).toBeUndefined()
  await page.getByRole("button",{name:"Next"}).click()
  await expect(page.getByRole("button",{name:"Actions for IDE 8"})).toBeVisible()
  await expect.poll(()=>calls["/projects/project-8/storage-usage"]).toBe(1)
})

test("activity distinguishes a running phase from a failure", async ({page}) => {
  const {responses} = await mockPortal(page)
  responses["/auth/session"] = {...session,user:{...session.user,admin:true}}
  const op = {id:"1",project:"alpha",kind:"service",service:"api",status:"Running",phase:"Waiting for sync",
    started_at:new Date().toISOString(),updated_at:new Date().toISOString(),username:"Member"}
  responses["/activity"] = {counts:{total:2,running:1,succeeded:0,failed:1},items:[
    op,{...op,id:"2",status:"Failed",failure:"Insufficient quota"},
  ]}
  await page.goto("/activity")
  const list = page.getByRole("region",{name:"Operations"})
  await expect(list.getByText("Waiting for sync")).toBeVisible()
  await expect(list.getByText("Insufficient quota")).toBeVisible()
  await page.getByRole("button",{name:/Failed 1/}).click()
  await expect(page).toHaveURL(/status=Failed/)
})

test("filtered DEV still checks production before recommending promotion", async ({page})=>{
  const {responses}=await mockPortal(page)
  responses["/auth/session"]={...session,user:{...session.user,roles:{alpha:"owner"}}}
  const dev = {...deployment,managed:true,production_configured:true}
  const prod = {...dev,application:"alpha-api-prod",environment:"prod"}
  responses["/deployments"]=[dev,prod]
  await page.goto("/deployments?env=dev")
  await expect(page.getByText("Same image")).toBeVisible()
  await expect(page.getByRole("button",{name:"Promote"})).toHaveCount(0)
  prod.health="Degraded"
  await refresh(page).click()
  await page.getByRole("button",{name:/Inspect/}).click()
  await expect(page).toHaveURL(/release=alpha-api-prod/)
  await expect(page.getByRole("region",{name:"Deployment details"})).toContainText("Production")
  await page.keyboard.press("Escape")
  await expect(page).toHaveURL(/env=dev$/)
  await expect(page.getByRole("button",{name:"Promote"})).toHaveCount(0)
})

test("registration can cancel or confirm discarding an unsaved draft", async ({page})=>{
  const {responses}=await mockPortal(page)
  responses["/auth/session"]={...session,user:{...session.user,roles:{alpha:"owner"}}}
  responses["/projects/alpha"]=alpha
  responses["/projects/alpha/production"]={configured:false}
  responses["/projects/alpha/services/dev/repositories"]={available:true,scope:"example.org/",items:[]}
  await page.goto("/projects/alpha/deployments?create=service")
  const name=page.getByPlaceholder("demo-api")
  await name.fill("draft-service")
  await page.keyboard.press("Escape")
  const confirm=page.getByRole("alertdialog")
  await confirm.getByRole("button",{name:"Cancel"}).click()
  await expect(confirm).toHaveCount(0)
  await expect(name).toHaveValue("draft-service")
  await page.keyboard.press("Escape")
  await confirm.getByRole("button",{name:"Discard changes"}).click()
  await expect(name).toHaveCount(0)
  await expect(page).toHaveURL(/alpha\/deployments$/)
})

test("workspace actions are isolated, sortable and directly searchable", async ({page})=>{
  const {responses}=await mockPortal(page)
  const one={id:"one",name:"analysis",state:"Stopped",cpu:2000,memory:4096,home:10,image:"python"}
  responses["/workspaces/mine"]={enabled:true,projects:{alpha:{images:["python"],items:[
    one,{...one,id:"two",cpu:1000,name:"notebook"},
  ]}}}
  responses["/projects/alpha/storage-usage"]={used:{one:123}}
  responses["/me/projects"]={alpha:{favorite:true}}
  let finish!:()=>void
  const pending=new Promise<void>(resolve=>{finish=resolve})
  await page.route("**/projects/alpha/workspaces/one/start",async route=>{
    await pending
    await route.fulfill({json:{}})
  })
  await page.goto("/workspaces")
  const table=page.getByRole("table")
  await table.getByRole("button",{name:"CPU"}).click()
  await expect(table.getByRole("row").nth(1)).toContainText("notebook")
  const first=table.getByRole("row").filter({hasText:"analysis"})
  try {
    await first.getByRole("button",{name:"Start"}).click()
    await expect(first.getByRole("button",{name:"Start"})).toBeDisabled()
    await expect(table.getByRole("row").nth(1).getByRole("button",{name:"Start"})).toBeEnabled()
  } finally { finish() }
  await page.keyboard.press("Control+k")
  const search=page.getByRole("dialog")
  await expect(search.getByText("Favorites & recent")).toBeVisible()
  await expect(search.getByText("Register service")).toHaveCount(0)
  await search.getByRole("textbox").fill("notebook")
  await search.getByRole("link",{name:/notebook/}).click()
  await expect(page.getByRole("region",{name:"Workspace details"})).toContainText("Runtime details")
  await expect(page).toHaveURL(/workspace=two/)
  await page.keyboard.press("Escape")
  await expect(page.getByRole("region",{name:"Workspace details"})).toHaveCount(0)
})

test("workspace creation guards navigation and closes after a successful save", async ({page})=>{
  const {responses} = await mockPortal(page)
  responses["/projects/alpha"]=alpha
  responses["/projects/alpha/workspaces"]=inventory
  responses["/projects/alpha/workspaces/capacity"]={fits:true}
  await page.goto("/projects/alpha/workspaces?create=workspace")
  const field=page.getByPlaceholder("model-research")
  await field.fill("training")
  await page.getByRole("button",{name:"Cancel",exact:true}).click()
  await page.getByRole("alertdialog").getByRole("button",{name:"Cancel"}).click()
  await expect(field).toHaveValue("training")
  await page.getByRole("button",{name:"Create workspace"}).click()
  await expect(field).toHaveCount(0)
  await expect(page.getByRole("alertdialog")).toHaveCount(0)
  await expect(page).toHaveURL(/alpha\/workspaces$/)
})

test("activity preserves the chosen operation, tab and list width", async ({page}) => {
  const {responses} = await mockPortal(page)
  responses["/auth/session"] = {...session,user:{...session.user,admin:true}}
  const now = new Date().toISOString()
  const items = ["alpha","beta","gamma"].map((project,i) => ({
    project,id:String(i+1),kind:"create",status:"Succeeded",phase:"done",started_at:now,updated_at:now,username:"Member",
  }))
  for (const item of items) {
    responses["/admin/operations/"+item.id] = item
    responses["/admin/operations/"+item.id+"/events"] = {items:[]}
  }
  responses["/activity"] = {items:items.slice(0,2)}
  await page.goto("/activity")
  await expect(page).toHaveURL(/operation=1/)
  const separator = page.getByRole("separator",{name:"Resize Operation list"})
  await expect(separator).toHaveAttribute("aria-valuenow","45")
  const bounds = (await separator.boundingBox())!
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 30)
  await page.mouse.down()
  await page.mouse.move(bounds.x - 45, bounds.y + 30, {steps:4})
  await page.mouse.up()
  await expect(separator).not.toHaveAttribute("aria-valuenow","45")
  await separator.dblclick()
  await expect(separator).toHaveAttribute("aria-valuenow","45")
  await separator.press("ArrowRight")
  await expect(separator).toHaveAttribute("aria-valuenow","47")
  await page.reload()
  await expect(separator).toHaveAttribute("aria-valuenow","47")
  await page.getByRole("tab",{name:"Details"}).click()
  await page.getByRole("button",{name:/create project.*alpha/i}).press("ArrowDown")
  await expect(page).toHaveURL(/operation=2/)
  await expect(page.getByRole("tab",{name:"Details"})).toHaveAttribute("aria-selected","true")
  responses["/activity"] = {items:[items[2],...items.slice(0,2)]}
  await refresh(page).click()
  await expect(page.getByRole("button",{name:/create project.*gamma/i})).toBeVisible()
  await expect(page.getByRole("button",{name:/create project.*beta/i})).toHaveAttribute("aria-pressed","true")
  await page.getByLabel("Maximize details").click()
  await expect(separator).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expect(separator).toBeVisible()
  await page.getByLabel("Close operation",{exact:true}).click()
  await page.reload()
  await expect(page.getByRole("button",{name:/create project.*gamma/i})).toBeVisible()
  await expect(separator).toHaveCount(0)
  await page.setViewportSize({width:360,height:780})
  await page.goto("/activity")
  const first = page.getByRole("button",{name:/create project.*gamma/i})
  await first.click()
  await expect(first).toBeHidden()
  await page.getByLabel("Back to list").click()
  await expect(first).toBeVisible()
})

test("infrastructure details follow the selected node and namespace", async ({page}) => {
  const {responses} = await mockPortal(page)
  responses["/auth/session"] = {...session,user:{...session.user,admin:true}}
  const usage = {cpu_cores:1,memory_bytes:2**30}
  const values = {usage,requests:usage,limits:usage}
  responses["/infrastructure"] = {
    status:"live", evaluated_at:new Date().toISOString(), metrics_available:true, usage,
    nodes:["worker-a","worker-b"].map(name=>({name,ready:true,...values,capacity:usage,allocatable:usage,host_usage:usage})),
    usage_groups:[{name:"projects",namespaces:[{namespace:"alpha-dev",...values}]}],
  }
  await page.goto("/infrastructure/nodes")
  await page.getByRole("button",{name:/worker-a/}).click()
  await page.getByRole("button",{name:"worker-b"}).click()
  await expect(page.getByRole("region",{name:"Node details"})).toContainText("worker-b")
  await page.keyboard.press("Escape")
  await expect(page.getByRole("region",{name:"Node details"})).toBeHidden()
  await page.goto("/infrastructure/namespaces")
  await page.getByRole("button",{name:/alpha-dev/}).click()
  await expect(page.getByRole("region",{name:"Namespace details"})).toContainText("alpha-dev")
})

test("members see consistent activity titles and targets without admin traces", async ({page})=>{
  const {responses,calls} = await mockPortal(page)
  const now = new Date().toISOString()
  const base = {project:"alpha",username:"Member",started_at:now,updated_at:now,status:"Succeeded",phase:"done"}
  const service = {...base,id:"2",kind:"service",service:"api",action:"deploy",environment:"prod"}
  responses["/activity"] = {items:[
    {...base,id:"1",kind:"workspace",action:"start",workspace:"training",workspace_id:"ws-1",own:true},
    service,{...base,id:"3",kind:"create"},
  ]}
  responses["/service-operations/2"] = {op:service,events:[]}
  await page.goto("/workspaces?project=alpha")
  await page.getByRole("link",{name:"Workspace activity"}).click()
  await expect(page).toHaveURL(/resource=workspace.*project=alpha/)
  await page.getByRole("button",{name:"Clear filters"}).click()
  const list = page.getByRole("region",{name:"Operations"})
  const detail = page.getByRole("region",{name:"Operation details"})
  for (const [title,target] of [["Start workspace","training"],["Deploy service","api · PROD"],["Create project","alpha"]]) {
    const row = list.getByRole("button",{name:new RegExp(title)})
    await expect(row.getByText(target,{exact:true})).toBeVisible()
    await row.click()
    await expect(detail.getByRole("heading",{name:title,exact:true})).toBeVisible()
    await expect(detail.getByText(target,{exact:true})).toBeVisible()
  }
  expect(calls["/admin/operations/3"]).toBeUndefined()
  expect(calls["/admin/operations"]).toBeUndefined()
})
