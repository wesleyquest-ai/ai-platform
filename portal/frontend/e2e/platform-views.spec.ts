import { expect, test } from "@playwright/test"
import { mockPortal, session } from "./portal-fixture"

test("reports redirect to admin statistics and drill down by period", async ({ page }) => {
  const { responses: r } = await mockPortal(page)
  r["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  r["/admin/report"] = {
    trend: [0, 0, 0, 1, 0, 1, 2],
    items: [{ project: "alpha", total: 4, failed: 2, succeeded: 1, workspaces: 2, deployments: 2 }],
  }
  await page.goto("/reports")
  await expect(page.getByRole("tab", { name: "Statistics" })).toHaveAttribute("aria-selected", "true")
  await expect(page.getByRole("link", { name: "Reports" })).toHaveCount(0)
  await page.getByRole("combobox", { name: "Report period" }).click()
  await page.getByRole("option", { name: "7 days" }).click()
  await expect(page.getByText(/33% success among completed/)).toBeVisible()
  await expect(page.getByRole("link", { name: /Failed 2/ })).toHaveAttribute(
    "href",
    "/activity?hours=168&status=Failed",
  )
  await page.getByRole("tabpanel").getByRole("link", { name: "Activity" }).click()
  await expect(page).toHaveURL(/activity\?project=alpha&hours=168/)
  await expect(page.getByRole("tab", { name: "Operations" })).toHaveAttribute("aria-selected", "true")
})
test("member cannot query admin statistics through deep links", async ({ page }) => {
  const { calls } = await mockPortal(page)
  await page.goto("/activity?section=statistics")
  await expect(page.getByRole("region", { name: "Operations" })).toBeVisible()
  await expect(page.getByRole("tab", { name: "Statistics" })).toHaveCount(0)
  expect(calls["/admin/report"]).toBeUndefined()
})

test("sidebar restores a list filter and pipeline pins persist", async ({ page }) => {
  const { responses: r } = await mockPortal(page)
  r["/pipelines"] = { items: [{ project: "alpha", dag: "train", environment: "dev" }], unavailable: [] }
  await page.goto("/pipelines?q=train")
  await page.getByRole("button", { name: "Pin train", exact: true }).click()
  const sidebar = page.getByRole("navigation", { name: "Primary navigation" })
  await sidebar.getByRole("link", { name: "Projects", exact: true }).click()
  await expect(page.getByRole("heading", { name: "Projects", exact: true })).toBeVisible()
  await sidebar.getByRole("link", { name: "Pipelines" }).click()
  await expect(page.getByRole("searchbox")).toHaveValue("train")
  await expect(page.getByRole("button", { name: "Unpin train" })).toBeVisible()
  await page.goto("/pipelines")
  await expect(page.getByRole("searchbox")).toHaveValue("")
})

test("infrastructure visual alignment, pending reasons and NFS coverage", async ({ page }) => {
  const { responses: r } = await mockPortal(page)
  r["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  const usage = { cpu_cores: 1, memory_bytes: 2 ** 30 }
  r["/infrastructure"] = {
    status: "live",
    metrics_available: true,
    evaluated_at: new Date().toISOString(),
    usage,
    capacity: usage,
    allocatable: usage,
    pending_pods: 1,
    pending_reasons: { "alpha-dev": { Unschedulable: 1 } },
    nodes: [],
    usage_groups: [{ name: "platform", usage, namespaces: [{ namespace: "airflow-prod", usage, pods: [] }] }],
  }
  r["/overview/history"] = []
  r["/infrastructure/storage/history"] = { "1800000000": 1, "1800000060": null, "1800000120": 0 }
  r["/infrastructure/storage"] = {}
  r["/integrations"] = { items: [] }
  await page.goto("/infrastructure")
  await expect(page.getByRole("region", { name: "Pending pod diagnostics" })).toContainText("Unschedulable")
  await expect(page.getByRole("region", { name: "NFS storage history" })).toContainText("2/3 samples")
  for (const width of [1366, 360]) {
    await page.setViewportSize({ width, height: 820 })
    const bar = page.getByRole("tablist", { name: "Infrastructure views" })
    const original = await bar.boundingBox()
    let top
    for (const name of [
      "Nodes",
      "Platform services",
      "Namespaces",
      "Connections",
      "Overview",
    ]) {
      const tab = bar.getByRole("tab", { name, exact: true })
      await tab.click()
      await expect(tab).toHaveAttribute("aria-selected", "true")
      const panel = page.getByRole("tabpanel", { name, exact: true })
      await expect(panel).toBeVisible()
      const bounds = await panel.boundingBox()
      top ??= bounds!.y
      expect(bounds!.y).toEqual(top)
      expect(await bar.boundingBox()).toEqual(original)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
    }
  }
})

test("platform services combine check namespaces within the same environment", async ({ page }) => {
  const { responses: r } = await mockPortal(page)
  r["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  const usage = { cpu_cores: 1, memory_bytes: 1024 }
  const namespaces = ["airflow-dev", "airflow-dev-check", "airflow-prod"].map((namespace) => ({
    namespace,
    service: namespace,
    service_status: namespace.endsWith("-check") ? "Needs attention" : "Ready",
    usage,
    pods: [{ name: namespace, phase: "Running", ready: true }],
  }))
  r["/infrastructure"] = {
    status: "live",
    evaluated_at: new Date().toISOString(),
    metrics_available: true,
    service_labels_available: true,
    usage,
    nodes: [],
    usage_groups: [{ name: "platform", usage, namespaces }],
  }
  r["/infrastructure/services/gitops"] = {}
  r["/infrastructure/services/history"] = { namespaces: {} }
  await page.goto("/infrastructure/services?env=dev")
  const cards = page.locator("main dl")
  await expect(cards).toContainText("Platform services1")
  await expect(cards).toContainText("Running pods2")
  await expect(cards).toContainText("2 cores")
  await expect(page.locator('[data-resource-key="airflow-dev"]')).toContainText("Needs attention")
  await page.locator('[data-resource-key="airflow-dev"]').click()
  await page.getByRole("combobox", { name: "Service namespace" }).click()
  await page.getByRole("option", { name: "airflow-dev-check" }).click()
  await expect(page).toHaveURL(/namespace=airflow-dev-check/)
})

test("activity chart opens a fixed 24 hour interval and clears it on period change", async ({ page }) => {
  const { responses: r } = await mockPortal(page)
  r["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  r["/admin/report"] = {
    items: [{ project: "alpha", total: 2, succeeded: 1, failed: 1, deployments: 1, workspaces: 1 }],
    trend: [1, 1],
    as_of: "2026-03-10T12:00:00Z",
    series: [
      { running: 0, failed: 1, succeeded: 0, unconfirmed: 0 },
      { running: 0, failed: 0, succeeded: 1, unconfirmed: 0 },
    ],
  }
  await page.goto("/activity?section=statistics")
  await page.getByRole("link", { name: /Running 0.*Failed 1/ }).click()
  await expect(page).toHaveURL(/window_end=2026-03-09T12/)
  await page.getByRole("combobox", { name: "Start time" }).click()
  await page.getByRole("option", { name: "Last 7 days" }).click()
  await expect(page).not.toHaveURL(/window_end/)
})

test("90 daily intervals stay within the mobile layout and support keyboard navigation", async ({page}) => {
  const {responses:r} = await mockPortal(page)
  r["/auth/session"] = {...session,user:{...session.user,admin:true}}
  r["/admin/report"] = {
    items:[{project:"alpha",total:90,succeeded:90,failed:0,deployments:90,workspaces:0}],
    trend:Array(90).fill(1), as_of:"2026-03-10T12:00:00Z",
    series:Array(90).fill({running:0,failed:0,succeeded:1,unconfirmed:0}),
  }
  await page.setViewportSize({width:360,height:740})
  await page.goto("/activity?section=statistics&period=90")
  const days=page.locator("figure a")
  await expect(days).toHaveCount(90)
  await expect(days.last()).toBeInViewport()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy()
  await days.last().press("Enter")
  await expect(page).toHaveURL(/window_end=2026-03-10T12/)
  await expect(page.getByRole("combobox",{name:"Start time"})).toBeVisible()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy()
})
