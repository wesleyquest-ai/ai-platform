import { expect, test, type Page } from "@playwright/test"
import { mockPortal, session } from "./portal-fixture"
const refresh = (page: Page) => page.getByRole("button", { name: "Refresh", exact: true })

test("activity distinguishes a running phase from a failure", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  const op = {
    id: "1",
    project: "alpha",
    kind: "service",
    service: "api",
    status: "Running",
    phase: "compare",
    action: "deploy",
    environment: "dev",
    started_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    username: "Member",
  }
  responses["/activity"] = {
    counts: { total: 2, running: 1, succeeded: 0, failed: 1 },
    items: [op, { ...op, id: "2", status: "Failed", failure: "Insufficient quota" }],
  }
  responses["/service-operations/1"] = { op, events: [] }
  responses["/service-operations/2"] = {
    op: { ...op, id: "2", status: "Failed", failure: "Insufficient quota" },
    events: [],
  }
  await page.goto("/activity")
  const list = page.getByRole("region", { name: "Operations" })
  const panel = page.getByRole("region", { name: "Operation details" })
  await expect(panel.getByText("Synchronize Argo CD")).toBeVisible()
  await expect(list.getByText(/2 operations/)).toBeVisible()
  await expect(list.getByText("Insufficient quota")).toHaveCount(0)
  await list.getByRole("button", { name: /Failed/ }).click()
  await expect(panel.getByText("Insufficient quota")).toBeVisible()
  await expect(panel.getByRole("link", { name: "View logs" })).toHaveAttribute("href", /tab=logs/)
  await expect(panel.getByRole("link", { name: "View events" })).toHaveAttribute("href", /tab=events/)
  await page.getByRole("button", { name: /Failed 1/ }).click()
  await expect(page).toHaveURL(/status=Failed/)
})

test("activity preserves the chosen operation, tab and list width", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  const now = new Date().toISOString()
  const items = ["alpha", "beta", "gamma"].map((project, i) => ({
    project,
    id: String(i + 1),
    kind: "create",
    status: "Succeeded",
    phase: "done",
    started_at: now,
    updated_at: now,
    username: "Member",
  }))
  for (const item of items) {
    responses["/admin/operations/" + item.id] = item
    responses["/admin/operations/" + item.id + "/events"] = { items: [] }
  }
  responses["/activity"] = { items: items.slice(0, 2) }
  await page.goto("/activity")
  await expect(page).toHaveURL(/operation=1/)
  const separator = page.getByRole("separator", { name: "Resize Operation list" })
  await expect(separator).toHaveAttribute("aria-valuenow", "45")
  const bounds = (await separator.boundingBox())!
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 30)
  await page.mouse.down()
  await page.mouse.move(bounds.x - 45, bounds.y + 30, { steps: 4 })
  await page.mouse.up()
  await expect(separator).not.toHaveAttribute("aria-valuenow", "45")
  await separator.dblclick()
  await expect(separator).toHaveAttribute("aria-valuenow", "45")
  await separator.press("ArrowRight")
  await expect(separator).toHaveAttribute("aria-valuenow", "47")
  await page.reload()
  await expect(separator).toHaveAttribute("aria-valuenow", "47")
  const views = page.getByRole("tablist", {name:"Operation views"})
  await expect(views).toBeVisible()
  const original = await views.boundingBox()
  for(const name of ["Logs","Resources","Overview","Details"]){
    await views.getByRole("tab",{name}).click()
    expect(await views.boundingBox()).toEqual(original)
  }
  await page.getByRole("button", { name: /create project.*alpha/i }).press("ArrowDown")
  await expect(page).toHaveURL(/operation=2/)
  await expect(page.getByRole("tab", { name: "Details" })).toHaveAttribute("aria-selected", "true")
  await page.reload()
  await expect(page.getByRole("tab", { name: "Details" })).toHaveAttribute("aria-selected", "true")
  responses["/activity"] = { items: [items[2], ...items.slice(0, 2)] }
  await refresh(page).click()
  await expect(page.getByRole("button", { name: /create project.*gamma/i })).toBeVisible()
  await expect(page.getByRole("button", { name: /create project.*beta/i })).toHaveAttribute("aria-pressed", "true")
  await page.getByLabel("Maximize details").click()
  await expect(separator).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expect(separator).toBeVisible()
  await page.getByLabel("Close operation", { exact: true }).click()
  await page.reload()
  await expect(page.getByRole("button", { name: /create project.*gamma/i })).toBeVisible()
  await expect(separator).toHaveCount(0)
  await page.setViewportSize({ width: 360, height: 780 })
  await page.goto("/activity")
  const first = page.getByRole("button", { name: /create project.*gamma/i })
  await first.click()
  await expect(first).toBeHidden()
  await page.getByLabel("Back to list").click()
  await expect(first).toBeVisible()
})

test("members see consistent activity titles and targets without admin traces", async ({ page }) => {
  const { responses, calls } = await mockPortal(page)
  const now = new Date().toISOString()
  const base = {
    project: "alpha",
    username: "Member",
    started_at: now,
    updated_at: now,
    status: "Succeeded",
    phase: "done",
  }
  const service = { ...base, id: "2", kind: "service", service: "api", action: "deploy", environment: "prod" }
  responses["/activity"] = {
    items: [
      {
        ...base,
        id: "1",
        kind: "workspace",
        action: "start",
        workspace: "training",
        workspace_id: "ws-1",
        own: true,
      },
      service,
      { ...base, id: "3", kind: "create" },
    ],
  }
  responses["/service-operations/2"] = { op: service, events: [] }
  await page.goto("/workspaces?project=alpha")
  await page.getByRole("link", { name: "Workspace activity" }).click()
  await expect(page).toHaveURL(/resource=workspace.*project=alpha/)
  await page.getByRole("button", { name: "Clear filters" }).click()
  const list = page.getByRole("region", { name: "Operations" })
  const detail = page.getByRole("region", { name: "Operation details" })
  for (const [title, target] of [
    ["Start workspace", "training"],
    ["Deploy service", "api · PROD"],
    ["Create project", "alpha"],
  ]) {
    const row = list.getByRole("button", { name: new RegExp(title) })
    await expect(row.getByText(target, { exact: true })).toBeVisible()
    await row.click()
    await expect(detail.getByRole("heading", { name: title, exact: true })).toBeVisible()
    await expect(detail.getByText(target, { exact: true })).toBeVisible()
  }
  expect(calls["/admin/operations/3"]).toBeUndefined()
  expect(calls["/admin/operations"]).toBeUndefined()
})

test("sidebar uses counts and legacy links open activity with live workspace actions", async ({ page }) => {
  const { calls, responses } = await mockPortal(page)
  responses["/activity/running"] = { running: 2 }
  const now = new Date().toISOString()
  const op = {
    id: "1",
    own: true,
    kind: "workspace",
    project: "alpha",
    workspace: "training",
    workspace_id: "ws-a",
    action: "restart",
    phase: "verify",
    status: "Running",
    username: "Member",
    started_at: now,
    updated_at: now,
  }
  responses["/activity"] = { items: [op] }
  responses["/projects/alpha/workspaces"] = { items: [{ id: "ws-a", name: "training", state: "Running" }] }
  await page.goto("/projects")
  await expect(page.getByLabel("2 running operations")).toBeVisible()
  expect(calls["/activity"]).toBeUndefined()
  await page.goto("/deployments?operation=1")
  await expect(page).toHaveURL(/activity\?operation=1/)
  const panel = page.getByRole("region", { name: "Operation details" })
  await expect(panel.getByText("Checking workspace state")).toBeVisible()
  await expect(panel.getByText("Replacement Pod ready")).toHaveCount(0)
  await expect(panel.getByRole("button", { name: "Open IDE" })).toBeVisible()
  await expect(panel.getByRole("link", { name: "View workspace" })).toHaveAttribute("href", /workspace=ws-a/)
  await expect(panel.getByRole("tab", { name: "Logs" })).toHaveCount(0)
  await panel.getByRole("tab", { name: "Details" }).click()
  await expect(panel.getByText(/Operation ID/)).toBeVisible()
})

test("registry history uses scoped summary and new completions notify once", async ({ page }) => {
  const { responses, calls } = await mockPortal(page)
  responses["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  const op = {
    id: "reg",
    username: "Operator",
    project: "",
    kind: "registry",
    service: "private",
    status: "Succeeded",
    action: "create",
    phase: "done",
    started_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }
  responses["/activity"] = { items: [op] }
  responses["/activity/running"] = { running: 0, recent: [] }
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/activity?resource=registry")
  await expect(page.getByRole("heading", { name: "Create registry" })).toBeVisible()
  await expect(page.getByRole("link", { name: "Manage registries" })).toBeVisible()
  expect(calls["/admin/operations/reg"]).toBeUndefined()
  responses["/activity/running"] = { running: 0, recent: [op] }
  await refresh(page).click()
  await page.getByRole("button", { name: "Dismiss notification" }).click()
  await refresh(page).click()
  await expect(refresh(page)).toBeEnabled()
  await expect(page.getByRole("button", { name: "Dismiss notification" })).toHaveCount(0)
})
