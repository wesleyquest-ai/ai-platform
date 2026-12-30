import { expect, test, type Page } from "@playwright/test"
import { mockPortal, session } from "./portal-fixture"

const compute = (cpu_cores: number, gib: number) => ({ cpu_cores, memory_bytes: gib * 2 ** 30 })
const quota = {
  cpuRequestMillis: 1000,
  cpuLimitMillis: 2000,
  memoryRequestMiB: 128,
  memoryLimitMiB: 512,
  pods: 4,
}
async function setup(page: Page) {
  const { responses: r, calls } = await mockPortal(page)
  r["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  const node = {
    name: "worker",
    ready: true,
    cordoned: false,
    capacity: compute(32, 504),
    allocatable: compute(18, 372),
    usage: compute(3, 8),
    requests: compute(8, 64),
  }
  r["/admin/projects"] = {
    enabled: true,
    projects: { alpha: { id: "alpha", development: quota, production: quota } },
    holds: { old: { id: "old", development: quota } },
  }
  r["/admin/resource-pool"] = { cpuMillis: 1000, memoryMiB: 1024 }
  r["/overview/history"] = []
  r["/infrastructure/storage"] = { capacity_bytes: 2 ** 40, available_bytes: 2 ** 39 }
  r["/infrastructure/storage/history"] = {}
  r["/infrastructure"] = {
    status: "live",
    evaluated_at: new Date().toISOString(),
    metrics_available: true,
    usage: compute(3, 8),
    capacity: node.capacity,
    allocatable: node.allocatable,
    requests: node.requests,
    nodes: [node],
    usage_groups: [],
  }
  return { r, calls, node }
}

test("allocation uses eligible allocatable only, includes cleanup holds and previews without writing", async ({
  page,
}) => {
  const { r, node, calls } = await setup(page)
  Object.assign(r["/infrastructure"] as object, {
    nodes: [node, { ...node, name: "draining", cordoned: true }, { ...node, name: "offline", ready: false }],
    allocatable: compute(54, 1116),
  })
  await page.goto("/infrastructure/allocation")
  await expect(page).toHaveURL(/infrastructure$/)
  await expect(page.getByRole("tab", { name: "Allocation" })).toHaveCount(0)
  const panel = page.getByRole("tabpanel")
  await expect(panel).toContainText("3 cores / 17 cores")
  await expect(panel).toContainText("0.375 GiB / 371 GiB")
  await expect(panel).toContainText("10 cores")
  await expect(panel).toContainText("308 GiB")
  await expect(panel).toContainText("512 GiB available of 1 TiB")
  await expect(panel).not.toContainText("Total capacity")
  await panel.getByRole("button", { name: "Project allocation settings" }).click()
  await page.getByLabel("Reserved CPU (cores)").fill("16")
  await expect(panel).toContainText("Budget exceeded by 1 core")
  await expect(page.getByRole("button", { name: "Save reserve" })).toBeDisabled()
  await page.getByRole("button", { name: "Cancel" }).click()
  await expect(panel).toContainText("3 cores / 17 cores")
  expect(calls["/admin/resource-pool"]).toBe(1)
  expect(calls["/infrastructure/placement"]).toBeUndefined()
  await page.getByRole("tab", { name: "Nodes" }).click()
  await page.getByRole("button", { name: /worker/ }).click()
  const cpu = page.getByRole("region", { name: "worker CPU" })
  await expect(cpu).toContainText("Reserved14 cores")
  await expect(cpu).toContainText("Allocatable18 cores")
  await expect(cpu).toContainText("Remaining10 cores")
})

test("auxiliary rows are discoverable without changing usage shares or hiding project quotas", async ({
  page,
}) => {
  const { r } = await setup(page)
  const usage = compute(0.005, 0.125)
  const check = "airflow-dev-check"
  Object.assign(r["/infrastructure"] as object, {
    usage: compute(0.01, 0.25),
    usage_groups: [
      {
        name: "platform",
        usage: compute(0.01, 0.25),
        namespaces: [
          { namespace: "airflow-dev", usage },
          { namespace: check, usage },
        ],
      },
      {
        name: "projects",
        usage: compute(0.0001, 0.0001),
        namespaces: [{ namespace: "lab-dev-check", usage: compute(0.0001, 0.0001) }],
      },
    ],
  })
  await page.goto("/infrastructure/namespaces")
  const table = page.getByRole("table", { name: "Namespace usage" })
  await expect(table).not.toContainText(check)
  await expect(table).toContainText("lab-dev-check")
  await expect(table).toContainText("<0.001 cores")
  await expect(table).toContainText("<0.001 GiB")
  await expect(table).toContainText("0.005 cores")
  await expect(table).toContainText("0.125 GiB")
  await expect(table).toContainText("50%")
  await expect(table.locator("tbody button svg")).toHaveCount(0)
  const toggle = page.getByLabel("Show auxiliary namespaces")
  await toggle.click()
  await expect(toggle).toBeChecked()
  await expect(table).toContainText(check)
  await toggle.click()
  await expect(toggle).not.toBeChecked()
  await expect(table).not.toContainText(check)
  await page.getByRole("searchbox").fill(check)
  await table.getByRole("button", { name: /airflow-dev-check/ }).click()
  await expect(page.getByRole("region", { name: "Namespace details" })).toContainText(check)
  await page.getByRole("button", { name: "Back to Namespaces" }).click()
  await page.getByRole("searchbox").clear()
  await page.getByRole("combobox", { name: "Namespace view" }).click()
  await page.getByRole("option", { name: "Project quotas" }).click()
  const quotas = page.getByRole("table", { name: "Project quota budgets" })
  await expect(quotas).toContainText("alpha-dev")
  await expect(quotas).toContainText("alpha-prod")
  await expect(quotas).toContainText("0.125 GiB")
  await page.setViewportSize({ width: 360, height: 760 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
})

test("settings keep exact API units and protect the last loaded reserve", async ({ page }) => {
  const { r } = await setup(page)
  r["/admin/resource-pool"] = { cpuMillis: 5, memoryMiB: 128 }
  await page.route("**/api/v1/admin/resource-pool", async (route) => {
    if (route.request().method() !== "POST") return route.fallback()
    await route.fulfill({ json: { commit: "abc", url: "https://example.test/commit/abc" } })
  })
  await page.goto("/infrastructure")
  await page.getByRole("button", { name: "Project allocation settings" }).click()
  const cpu = page.getByLabel("Reserved CPU (cores)")
  await expect(cpu).toHaveValue("0.005")
  await cpu.fill("0.0001")
  const save = page.getByRole("button", { name: "Save reserve" })
  await expect(save).toBeDisabled()
  await cpu.fill("0.25")
  await page.getByLabel("Reserved memory (GiB)").fill("0.5")
  const post = page.waitForRequest(
    (req) => req.method() === "POST" && req.url().endsWith("/admin/resource-pool"),
  )
  await save.click()
  expect((await post).postDataJSON()).toEqual({
    previous: { cpuMillis: 5, memoryMiB: 128 },
    reserved: { cpuMillis: 250, memoryMiB: 512 },
  })
  await expect(page.getByText(/Waiting for catalog synchronization/)).toBeVisible()
})
