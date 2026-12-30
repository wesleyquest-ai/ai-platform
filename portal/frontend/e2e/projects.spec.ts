import { expect, test, type Page } from "@playwright/test"
import { mockPortal, alpha, session, project, inventory } from "./portal-fixture"
const refresh = (page: Page) => page.getByRole("button", { name: "Refresh", exact: true })

test("personal project cards prioritize favorites and distinguish usage from limits", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/projects"] = { demo: false, items: [project, { ...project, name: "Beta project", id: "beta" }] }
  responses["/me/projects"] = { beta: { favorite: true } }
  const sample = { cpu_cores: 1, memory_bytes: 1024 ** 3 }
  responses["/overview/usage"] = {
    status: "live",
    evaluated_at: new Date().toISOString(),
    membership: null,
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
  await page.goto("/projects/alpha/resources")
  await page.getByText(/Quota details/).click()
  const bars = page.getByRole("progressbar", { name: /^requests.(cpu|memory) quota used$/ })
  const palettes: string[][] = []
  for(const theme of ["light","dark"]) {
    if(theme==="dark")await page.getByLabel("Switch to dark mode").click()
    await expect(bars).toHaveCount(2)
    const colors = await bars.evaluateAll(elements=>elements.map(el=>getComputedStyle(el).color))
    await page.getByRole("link",{name:/^storage$/i}).click()
    const storage=page.getByRole("progressbar",{name:"requests.storage"})
    await expect(storage).toBeVisible()
    colors.push(await storage.evaluate(el=>getComputedStyle(el).color))
    expect(new Set(colors).size).toBe(3)
    palettes.push(colors)
    await page.getByRole("link",{name:/^usage$/i}).click()
    await page.getByText(/Quota details/).click()
  }
  expect(palettes[0]).not.toEqual(palettes[1])
})

test("administrator overview links pressure on a ready node to Nodes", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/auth/session"] = { ...session, user: { ...session.user, admin: true, roles: {} } }
  responses["/admin/operations"] = { items: [] }
  responses["/infrastructure/health"] = {
    status: "live",
    nodes: [{ ready: true, memory_pressure: true }],
    services: [],
  }
  await page.goto("/")
  const cluster = page.getByRole("region", { name: "Cluster overview" })
  const nodes = cluster.getByRole("link", { name: /Memory pressure/ })
  await expect(nodes).toHaveAttribute("href", "/infrastructure/nodes")
  await expect(nodes).toContainText("1 / 1 nodes ready")
})

test("infrastructure separates resource and group colors and clears resolved warnings", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  responses["/admin/operations"] = { items: [] }
  const compute = (cpu: number, memory: number) => ({ cpu_cores: cpu, memory_bytes: memory * 2 ** 30 })
  const cluster = {
    status: "live",
    metrics_available: true,
    evaluated_at: new Date().toISOString(),
    capacity: compute(10, 20),
    allocatable: compute(10, 20),
    usage: compute(4, 8),
    requests: compute(8.5, 20),
    nodes: [{ name: "node-1", ready: true, disk_pressure: true }],
    pending_pods: 2,
    usage_groups: ["platform", "projects", "system", "other"].map((name) => ({
      name,
      usage: compute(1, 2),
      namespaces: [],
    })),
  }
  responses["/infrastructure"] = cluster
  responses["/infrastructure/storage"] = { capacity_bytes: 1000, available_bytes: 80 }
  await page.goto("/infrastructure")
  await expect(page.getByText(/Less than 10% of NFS/)).toBeVisible()
  const panel = page.getByRole("tabpanel")
  const pending = panel.getByRole("region", { name: "Pending pod diagnostics" })
  const pressure = panel.getByRole("link", { name: /pressure needs attention/ })
  await expect(pressure).toHaveAttribute("href", "/infrastructure/nodes")
  await expect(pending).toContainText("Pending pods · 2")
  const progress = panel.getByRole("progressbar", { name: /Requested/ })
  await expect(progress).toHaveCount(2)
  await expect(panel.getByText("Resource distribution")).toHaveCount(0)
  const groups = panel.locator("button[aria-pressed]")
  for (const theme of ["light", "dark"]) {
    if (theme === "dark") await page.getByLabel("Switch to dark mode").click()
    const resources = await progress.evaluateAll((bars) => bars.map((bar) => getComputedStyle(bar).color))
    await expect(progress.first()).toHaveCSS("height", "8px")
    await page.getByRole("tab",{name:"Namespaces"}).click()
    await expect(groups).toHaveCount(4)
    const colors = await groups
      .locator("span[style]")
      .evaluateAll((links) => links.map((link) => getComputedStyle(link).backgroundColor))
    expect(new Set([...resources, ...colors]).size).toBe(6)
    await page.getByRole("tab",{name:"Overview"}).click()
    await expect(panel.getByText("85%", { exact: true })).toHaveClass(/text-warning/)
    await expect(panel.getByText("100%", { exact: true })).toHaveClass(/text-destructive/)
  }
  cluster.nodes[0].disk_pressure = false
  cluster.pending_pods = 0
  responses["/infrastructure/storage"] = { capacity_bytes: 1000, available_bytes: 100 }
  await refresh(page).click()
  await expect(pending).toHaveCount(0)
  await expect(page.getByText(/Less than 10% of NFS/)).toHaveCount(0)
  await expect(pressure).toHaveCount(0)
  await page.setViewportSize({ width: 360, height: 780 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
  await page.getByRole("tab",{name:"Namespaces"}).click()
  await groups.filter({ hasText: "Projects" }).click()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
  await expect(page).toHaveURL(/infrastructure\/namespaces\?group=projects/)
  await expect(groups.filter({hasText:"Projects"})).toHaveAttribute("aria-pressed","true")
  await page.getByRole("button",{name:"Show all groups"}).click()
  await expect(page).toHaveURL(/infrastructure\/namespaces$/)
})

test("project preset keeps the reviewed quota and allows customization", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  responses["/admin/operations"] = { items: [] }
  responses["/admin/projects"] = { enabled: true, projects: {} }
  responses["/admin/resource-pool"] = { cpuMillis: 0, memoryMiB: 0 }
  responses["/admin/projects/quota-defaults"] = {
    cpuRequestMillis: 100,
    cpuLimitMillis: 100,
    memoryRequestMiB: 128,
    memoryLimitMiB: 128,
    defaultStorageGi: 10,
    defaultClaims: 5,
  }
  const allocatable = { cpu_cores: 8, memory_bytes: 16 * 2 ** 30 }
  responses["/infrastructure"] = {
    status: "live",
    nodes: [
      {
        name: "worker",
        ready: true,
        cordoned: false,
        allocatable,
        capacity: allocatable,
        requests: { cpu_cores: 1, memory_bytes: 0 },
      },
    ],
  }
  await page.goto("/projects/new")
  await page.getByLabel("Project ID", { exact: true }).fill("project-test")
  await page.getByLabel("Display name").fill("Test")
  await page.getByText(/Node capacity/).click()
  await expect(page.getByText(/Most CPU left/)).toContainText("7 cores")
  await page.getByRole("button", { name: /Medium/ }).click()
  await page.getByRole("button", { name: /Custom/ }).click()
  await expect(page.getByLabel("CPU requests (cores)", { exact: true })).toHaveValue("2")
  await page.getByRole("button", { name: /Small/ }).click()
  await expect(page.getByLabel("CPU requests (cores)", { exact: true })).toHaveCount(0)
  await page.getByRole("button", { name: "Review project" }).click()
  await expect(page.getByText("CPU (cores)").locator("..")).toContainText("1 / 1")
  await expect(page.getByRole("button", { name: "Create project" })).toBeEnabled()
})

test("infrastructure details follow the selected node and namespace", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  const usage = { cpu_cores: 1, memory_bytes: 2 ** 30 }
  const values = { usage, requests: usage, limits: usage }
  responses["/infrastructure"] = {
    status: "live",
    evaluated_at: new Date().toISOString(),
    metrics_available: true,
    usage,
    nodes: ["worker-a", "worker-b"].map((name) => ({
      name,
      ready: true,
      ...values,
      capacity: usage,
      allocatable: usage,
      host_usage: usage,
      namespace_usage: { "alpha-dev": usage },
    })),
    usage_groups: [{ name: "projects", usage, namespaces: [{ namespace: "alpha-dev",active_pods:1, ...values }] }],
  }
  await page.goto("/infrastructure/nodes")
  await page.getByRole("button", { name: /worker-a/ }).click()
  await expect(page.getByRole("region", { name: "Node details" })).toContainText("worker-a")
  await expect(page.getByRole("link", { name: /alpha-dev.*1 core/ })).toHaveAttribute(
    "href",
    "/infrastructure/namespaces?namespace=alpha-dev",
  )
  await page.getByRole("button", { name: "Back to Nodes" }).click()
  await page.getByRole("button", { name: /worker-b/ }).click()
  await expect(page.getByRole("region", { name: "Node details" })).toContainText("worker-b")
  await page.keyboard.press("Escape")
  await expect(page.getByRole("region", { name: "Node details" })).toBeHidden()
  await page.goto("/infrastructure/namespaces")
  await page.getByRole("button", { name: /alpha-dev/ }).click()
  await expect(page.getByRole("region", { name: "Namespace details" })).toContainText("alpha-dev")
})

test("members cannot open the admin directory", async ({ page }) => {
  await mockPortal(page)
  await page.goto("/directory")
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible()
})

test("mobile dark administration pages and the legacy allocation link handle missing nodes", async ({
  page,
}) => {
  const { responses } = await mockPortal(page)
  responses["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  responses["/admin/directory"] = {
    users: [{ id: "a", username: "researcher", roles: { alpha: "viewer" } }],
    groups: [],
  }
  responses["/admin/report"] = {
    items: [{ project: "alpha", total: 4, succeeded: 3, failed: 1, deployments: 3, workspaces: 1 }],
  }
  const compute = { cpu_cores: 1, memory_bytes: 2 ** 30 }
  responses["/infrastructure"] = {
    status: "live",
    nodes: [],
    usage_groups: [],
    metrics_available: true,
    usage: compute,
    allocatable: compute,
  }
  responses["/admin/projects"] = { enabled: true, projects: {} }
  responses["/admin/resource-pool"] = { cpuMillis: 0, memoryMiB: 0 }
  responses["/infrastructure/storage"] = {}
  responses["/admin/audit"] = {
    items: [
      {
        id: "event",
        actor: "one",
        username: "Operator",
        category: "group",
        action: "create",
        target: "research",
        changes: { role: "developer" },
        occurred_at: new Date().toISOString(),
      },
    ],
  }
  await page.setViewportSize({ width: 320, height: 740 })
  for (const [path, label] of [
    ["infrastructure/allocation", "Project quotas"],
    ["directory", "researcher"],
    ["audit", "group · create"],
  ]) {
    await page.goto("/" + path)
    await page.evaluate(() => document.documentElement.classList.add("dark"))
    await expect(page.getByText(label, { exact: true })).toBeVisible()
    if (path === "infrastructure/allocation") await expect(page).toHaveURL(/infrastructure$/)
    if (path === "directory") {
      await expect(page.getByRole("button", { name: "New group" })).toHaveCount(0)
      await expect(page.getByRole("tab", { name: "Groups" })).toHaveCount(0)
    }
    if (path === "audit") {
      await page.locator("summary").press("Enter")
      await expect(page.getByText("Actor · one")).toBeVisible()
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
  }
})

test("project quotas distinguish exhausted, unknown and remaining capacity", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/projects/alpha"] = {
    ...alpha,
    quotas: [
      {
        name: "project-capacity",
        entries: [
          ...alpha.quotas[0].entries,
          { resource: "pods", used: "4", hard: "4" },
          { resource: "requests.nvidia.com/gpu", used: null, hard: "1" },
          { resource: "persistentvolumeclaims", used: "1", hard: "4" },
        ],
      },
    ],
  }
  responses["/projects/alpha/production"] = { configured: false }
  responses["/projects/alpha/workspaces"] = inventory
  await page.goto("/projects/alpha")
  await page.goto("/projects/alpha/resources")
  await page.getByText(/Quota details/).click()
  await expect(page.getByText("Quota reached")).toBeVisible()
  await expect(page.getByText("Usage unavailable", { exact: true })).toBeVisible()
  await page.getByRole("link",{name:/^storage$/i}).click()
  await expect(page.getByText("3 available", { exact: true })).toBeVisible()
  await expect(page.getByRole("progressbar", { name: "Development GPU allocated" })).toHaveCount(0)
})

test("service cards distinguish partial measurements, idle pods and missing data", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  const usage = { cpu_cores: 1, memory_bytes: null }
  const namespaces = [
    { namespace: "idle", service_status:"Idle", usage, pods: [] },
    { namespace: "missing", usage: { cpu_cores: null, memory_bytes: null }, pods: null },
  ]
  responses["/infrastructure"] = {
    status: "live",
    evaluated_at: new Date().toISOString(),
    metrics_available: true,
    service_labels_available: true,
    usage,
    nodes: [],
    usage_groups: [{ name: "platform", usage, namespaces }],
  }
  responses["/infrastructure/services/gitops"] = {}
  responses["/infrastructure/services/history"] = { namespaces: {} }
  await page.goto("/infrastructure/services")
  const cards = page.locator("main dl")
  await expect(cards).toContainText("1 core")
  await expect(cards).toContainText("Memory usage—")
  await expect(cards).toContainText("Running pods0Partial")
  await expect(cards.getByText("Partial · 1/2 services")).toHaveCount(2)
  await page.getByRole("searchbox").fill("idle")
  await expect(cards.getByText(/Partial/)).toHaveCount(0)
  const trigger = page.getByRole("button", { name: /idle.*0 active pods/i })
  await trigger.click()
  await expect(page.getByText("No active pods.")).toBeVisible()
  await page.getByRole("button", { name: "Back to Platform services" }).click()
  await expect(trigger).toBeFocused()
  await expect(page).toHaveURL(/services\?q=idle$/)
})

test("overview icons precede project labels and the project tabs support keyboard navigation", async ({
  page,
}) => {
  const { responses } = await mockPortal(page)
  responses["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  await page.goto("/")
  const links = page.getByRole("region", { name: "Project summary" }).getByRole("link")
  await expect(links).toHaveCount(3)
  for (const link of await links.all()) {
    const icon = (await link.locator("svg").boundingBox())!
    const text = (await link.locator("svg + span").boundingBox())!
    expect(text.x - icon.x - icon.width).toBeGreaterThanOrEqual(8)
  }
  await links.first().click()
  await page.getByRole("tab", { name: "All projects" }).press("ArrowRight")
  await expect(page.getByRole("tab", { name: "Favorites" })).toHaveAttribute("aria-selected", "true")
  await expect(page).toHaveURL(/scope=favorites/)
  await page.getByRole("tab", { name: "My projects" }).click()
  await expect(page.getByRole("link", { name: /Alpha project/ })).toBeVisible()
})

test("recent projects show visited projects in most recent order", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/projects"] = {
    demo: false,
    items: [
      project,
      { ...project, id: "beta", name: "Beta project" },
      { ...project, id: "gamma", name: "Gamma project" },
    ],
  }
  responses["/me/projects"] = {
    alpha: { visited_at: "2026-02-01T12:00:00Z" },
    beta: { visited_at: "2026-02-03T12:00:00Z" },
  }
  await page.goto("/projects")
  await page.getByRole("tab", { name: "Recent", exact: true }).click()
  const rows = page.locator("tbody tr")
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toContainText("Beta project")
})

test("project overview compares both environments and links to combined resource cards", async ({ page }) => {
  const { responses: r } = await mockPortal(page)
  r["/projects/alpha"] = alpha
  r["/projects/alpha/production"] = {
    configured: true,
    namespace: "alpha-prod",
    state: "Active",
    status: "Healthy",
    quotas: alpha.quotas,
    pods: [],
  }
  r["/projects/alpha/workspaces"] = {
    ...inventory,
    items: [{ id: "stopped", state: "Stopped", name: "offline", image:"python",cpu:500,memory:1024,home:10 }],
  }
  r["/projects/alpha/usage"] = { cpu_cores: { status: "available", value: 0.1 } }
  r["/me/projects"] = { alpha: { description: "Research project" } }
  await page.goto("/projects/alpha")
  await expect(page.getByText("Project information")).toHaveCount(0)
  await expect(page.getByText("Research project", { exact: false })).toBeVisible()
  await expect(page.getByRole("button",{name:"Start",exact:true})).toBeVisible()
  const summary = page.getByRole("region", { name: "Environment summary" })
  await expect(summary.getByRole("link", { name: /Deployments/ })).toHaveCount(2)
  await expect(summary.getByRole("link", { name: /Pipelines/ })).toHaveCount(2)
  await expect(summary.getByRole("link", { name: "Production" })).toHaveAttribute(
    "href",
    "/projects/alpha/resources?env=prod",
  )
  await page.setViewportSize({ width: 360, height: 740 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
  await summary.getByRole("link", { name: "Development" }).click()
  const usage = page.getByRole("region", { name: "Resource usage" })
  await expect(usage).toContainText("No workloads")
  await expect(usage).not.toContainText("Requests")
  await page.getByText(/Quota details/).click()
  const table=page.getByRole("table",{name:"Resource quotas for project-capacity"})
  await expect(table).toContainText("0.5 cores / 2 cores")
  await expect(table).toContainText("1 GiB / 8 GiB")
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
  await expect(page.getByText("Allocated / project quota", { exact: true })).toHaveCount(0)
})
