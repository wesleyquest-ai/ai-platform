import { test, expect } from "@playwright/test"
import { alpha, mockPortal, session } from "./portal-fixture"

test("pipeline directory opens a DAG and switching project clears the old DAG", async ({ page }) => {
  const { responses: r } = await mockPortal(page)
  const beta = { ...alpha, id: "beta", name: "Vision Lab" }
  r["/auth/session"] = {
    ...session,
    user: { ...session.user, projects: ["alpha", "beta"], roles: { alpha: "developer", beta: "viewer" } },
  }
  r["/projects"] = { demo: false, items: [alpha, beta] }
  r["/pipelines"] = { items: [{ project: "alpha", dag: "train" }], unavailable: [] }
  r["/projects/alpha"] = alpha
  r["/projects/beta"] = beta
  r["/projects/alpha/pipelines"] = { dags: ["train"], can_run: true }
  r["/projects/alpha/pipelines/train/runs"] = { runs: [], paused: false, more: false }
  r["/projects/beta/pipelines"] = { dags: [], can_run: false }
  await page.goto("/pipelines")
  await page.getByRole("button", { name: "train", exact: true }).click()
  await expect(page.getByRole("region", { name: "Pipeline details" })).toBeVisible()
  await page.getByRole("button", { name: "Back to Pipelines" }).click()
  await page.getByRole("link", { name: "alpha", exact: true }).click()
  await page.getByRole("button", { name: "train", exact: true }).click()
  await expect(page).toHaveURL(/alpha\/pipelines\?dag=train/)
  async function switchProject() {
    await page.getByRole("button", { name: /Switch project/ }).click()
    const box = page.getByRole("combobox", { name: "Find a project" })
    await box.fill("vision")
    await box.press("Enter")
  }
  await switchProject()
  await expect(page).toHaveURL(/beta\/pipelines$/)
  await page.goto("/projects/alpha/workspaces")
  await switchProject()
  await expect(page).toHaveURL(/projects\/beta$/)
})
test("mobile activity keeps project scope and read notifications survive reload", async ({ page }) => {
  const { responses: r } = await mockPortal(page)
  r["/projects/alpha"] = alpha
  r["/activity/running"] = {
    running: 1,
    recent: [{ id: "op", kind: "pipeline", project: "alpha", service: "train", status: "Succeeded" }],
  }
  await page.setViewportSize({ width: 360, height: 740 })
  const request = page.waitForRequest((req) => req.url().includes("/api/v1/activity?"))
  await page.goto("/projects/alpha/activity?project=beta")
  expect(new URL((await request).url()).searchParams.get("project")).toBe("alpha")
  await expect(page.getByRole("tab", { name: "Activity" })).toBeInViewport({ ratio: 0.95 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
  await page.getByRole("button", { name: "Notifications, 1 unread" }).click()
  await page.getByRole("button", { name: "Mark all read" }).click()
  await page.reload()
  await page.getByRole("button", { name: "Notifications, 0 unread" }).click()
  await expect(page.getByText(/Run pipeline · train/)).toBeVisible()
})

test("sidebar preference persists and project administration is separated from tabs", async ({ page }) => {
  const { responses: r } = await mockPortal(page)
  r["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  r["/projects/alpha"] = alpha
  await page.goto("/projects/alpha")
  await page.getByRole("button", { name: "Manage", exact: true }).click()
  await expect(page.getByRole("menuitem", { name: "Settings" })).toBeVisible()
  await expect(page.getByRole("tab", { name: "Members" })).toHaveCount(0)
  await page.keyboard.press("Escape")
  await page.keyboard.press("Control+b")
  await expect(page.locator('[data-side][data-state="collapsed"]')).toBeVisible()
  await page.reload()
  await expect(page.locator('[data-side][data-state="collapsed"]')).toBeVisible()
})

test("failed notifications link to the matching release and personal workspace", async ({ page }) => {
  const { responses: r } = await mockPortal(page)
  const op = { project: "alpha", status: "Failed" }
  r["/activity/running"] = {
    running: 0,
    recent: [
      { ...op, id: "release", kind: "service", environment: "prod", service: "api" },
      { ...op, id: "workspace", kind: "workspace", workspace_id: "one", workspace: "training" },
    ],
  }
  r["/deployments"] = ["dev", "prod"].map((environment) => ({
    project: "alpha",
    service: "api",
    environment,
    application: "alpha-api-" + environment,
  }))
  await page.goto("/projects")
  await page.getByRole("button", { name: "Notifications, 2 unread" }).click()
  const links = page.getByRole("link", { name: "View resource" })
  await expect(links.first()).toHaveAttribute("href", "/deployments?project=alpha&release=alpha-api-prod")
  await expect(links.last()).toHaveAttribute("href", "/workspaces?project=alpha&workspace=one")
})
