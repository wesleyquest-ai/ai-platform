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
    allocatable_pods: 110,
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
    running_pods: 12,
    usage_groups: [],
  }
  return { r, calls, node }
}

test("allocation uses eligible allocatable only, includes cleanup holds and is read only", async ({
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
  await expect(panel.getByRole("link",{name:"CPU by node"})).toHaveAttribute("href","/infrastructure/nodes")
  await expect(panel).not.toContainText("Remaining")
  await expect(panel).toContainText("512 GiB / 1 TiB")
  await expect(panel).not.toContainText("Total capacity")
  await expect(panel.getByRole("button", { name: /settings/i })).toHaveCount(0)
  await expect(panel).toContainText("12 / 330")
  await expect(panel.getByText("NFS storage", { exact: true })).toHaveCount(1)
  await expect(panel.getByRole("meter", { name: "Used space" })).toHaveAttribute("aria-valuenow", "50")
  expect(calls["/admin/resource-pool"]).toBe(1)
  expect(calls["/infrastructure/placement"]).toBeUndefined()
  await page.getByRole("tab", { name: "Nodes" }).click()
  await page.getByRole("button", { name: /worker/ }).click()
  const cpu = page.getByRole("region", { name: "worker CPU" })
  await expect(cpu).toContainText("Reserved14 cores")
  await expect(cpu).toContainText("Allocatable18 cores")
  await expect(cpu).toContainText("Remaining10 cores")
})

test("activity filters include check workloads and preserve unknown rows without changing usage shares or hiding project quotas", async ({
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
          { namespace: check, usage, active_pods: 1 },
          { namespace: "idle-test", usage: compute(0, 0), active_pods: 0 },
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
  await expect(table).toContainText(check)
  await expect(table).not.toContainText("idle-test")
  await expect(table).not.toContainText("lab-dev-check")
  await expect(table.getByRole("columnheader",{name:"Active pods"})).toBeVisible()
  await expect(table).toContainText("0.005 cores")
  await expect(table).toContainText("0.125 GiB")
  await expect(table).toContainText("50%")
  await page.getByRole("searchbox").fill("idle-test")
  await expect(table).toContainText("idle-test")
  await expect(page.getByText("Searching all activity states")).toBeVisible()
  await page.getByRole("searchbox").clear()
  await expect(table).not.toContainText("idle-test")
  await page.getByRole("button", { name: /View unknown activity/ }).click()
  await expect(table).toContainText("lab-dev-check")
  await expect(table).toContainText("<0.001 cores")
  await expect(table).toContainText("<0.001 GiB")
  await expect(table.locator("tbody button svg")).toHaveCount(0)
  const activity = page.getByRole("combobox", { name: "Namespace activity" })
  await activity.click()
  await page.getByRole("option", { name: "Idle" }).click()
  await expect(table).toContainText("idle-test")
  await expect(table).not.toContainText(check)
  await expect(table).not.toContainText("lab-dev-check")
  await activity.click()
  await page.getByRole("option", { name: "All namespaces" }).click()
  await expect(table).toContainText(check)
  await expect(table).toContainText("idle-test")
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

test("project quotas show budget overruns without editing the reserve", async ({ page }) => {
  const { r } = await setup(page)
  r["/admin/resource-pool"] = { cpuMillis: 16000, memoryMiB: 128 }
  await page.goto("/infrastructure")
  await expect(page.getByRole("tabpanel")).toContainText("Budget exceeded by 1 core")
  await page.getByRole("link", { name: "By environment" }).click()
  await expect(page.getByRole("table", { name: "Project quota budgets" })).toBeVisible()
})

test("node asset is the display name and Kubernetes name remains the stable key", async ({page}) => {
  const {node} = await setup(page)
  Object.assign(node, {asset_id:"sample-node-01",hostname:"host-a",cluster:"sample"})
  await page.goto("/infrastructure/nodes")
  const row = page.getByRole("button",{name:/sample-node-01/})
  await expect(row).toBeVisible()
  await page.getByLabel("Search nodes").fill("worker")
  await row.click()
  await expect(page).toHaveURL(/node=worker/)
  for (const text of ["worker","host-a","sample","sample-node-01"]) {
    await expect(page.getByText(text,{exact:true})).toBeVisible()
  }
})
