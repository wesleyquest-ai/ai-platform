import { expect, test } from "@playwright/test"
import { mockPortal, session } from "./portal-fixture"

test("reports redirect to admin statistics and drill down by period", async ({ page }) => {
  const { responses: r } = await mockPortal(page)
  r["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  r["/admin/report"] = {
    items: [{ project: "alpha", total: 4, failed: 2, succeeded: 1, workspaces: 2, deployments: 2 }],
  }
  await page.goto("/reports")
  await expect(page.getByRole("tab", { name: "Statistics" })).toHaveAttribute("aria-selected", "true")
  await expect(page.getByRole("link", { name: "Reports" })).toHaveCount(0)
  await page.getByRole("combobox", { name: "Report period" }).click()
  await page.getByRole("option", { name: "7 days" }).click()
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
      "Connections",
      "Namespaces",
      "Allocation",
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
