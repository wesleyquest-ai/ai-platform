import { expect, test } from "@playwright/test"
import { alpha, deployment, mockPortal, project, session } from "./portal-fixture"

test("project paging uses server totals and resets on search", async ({ page }) => {
  await mockPortal(page)
  const catalog = Array.from({ length: 13 }, (_, i) => ({ ...project, id: "lab-" + i, name: "Lab " + i }))
  await page.route("**/api/v1/projects?*", (route) => {
    const params = new URL(route.request().url()).searchParams
    const n = Number(params.get("page"))
    const items = catalog.filter((r) => r.name.includes(params.get("q") ?? ""))
    return route.fulfill({
      json: {
        demo: false,
        items: items.slice(10 * n - 10, 10 * n),
        page: n,
        total: items.length,
        counts: { Healthy: 13 },
      },
    })
  })
  await page.goto("/projects")
  await expect(page.getByText("1–10 of 13")).toBeVisible()
  await page.getByRole("button", { name: "Next page" }).click()
  await expect(page.getByText("11–13 of 13")).toBeVisible()
  await page.getByRole("searchbox").fill("Lab 12")
  await expect(page.getByText("1–1 of 1")).toBeVisible()
  await expect(page.getByRole("link", { name: /Lab 12/ })).toBeVisible()
})

test("deployment pages keep the other environment for diagnostics and reset on filtering", async ({
  page,
}) => {
  await mockPortal(page)
  await page.route("**/api/v1/deployments?*", (route) => {
    const params = new URL(route.request().url()).searchParams
    const n = Number(params.get("page"))
    const dev = { ...deployment, service: "api-" + n, application: "api-" + n + "-dev" }
    const prod = { ...dev, environment: "prod", application: "api-" + n + "-prod", health: "Degraded" }
    return route.fulfill({
      json: {
        page: n,
        items: [dev, prod],
        visible: [dev.application],
        total: 9,
        projects: ["alpha"],
        counts: { "": 9, Healthy: 9 },
        selected: null,
      },
    })
  })
  await page.goto("/deployments?env=dev")
  await expect(page.getByRole("button", { name: "Inspect PROD" })).toBeVisible()
  await page.getByRole("button", { name: "Next", exact: true }).click()
  await expect(page.getByRole("button", { name: "api-2", exact: true })).toBeVisible()
  await page.getByRole("button", { name: /Healthy\s*9/ }).click()
  await expect(page.getByRole("button", { name: "api-1", exact: true })).toBeVisible()
})

test("explicit project environment is remembered only for navigation inside that project", async ({
  page,
}) => {
  const { responses: r } = await mockPortal(page)
  r["/projects/alpha"] = alpha
  r["/projects/alpha/pipelines"] = { dags: [], connected: true }
  r["/projects/alpha/pipelines-prod"] = { dags: [], connected: true }
  r["/projects/alpha/production"] = {
    configured: true,
    namespace: "alpha-prod",
    state: "Active",
    status: "Healthy",
    quotas: [],
  }
  await page.goto("/projects/alpha/pipelines")
  await page.getByRole("combobox", { name: "Environment" }).click()
  await page.getByRole("option", { name: "Production" }).click()
  await page.getByRole("tab", { name: "Overview" }).click()
  await page.getByRole("tab", { name: "Deployments" }).click()
  await expect(page).toHaveURL(/deployments\?env=prod/)
  await page.goto("/projects/alpha/pipelines?env=dev")
  await expect(page.getByRole("combobox", { name: "Environment" })).toContainText("Development")
})

test("long running deployments give a next step without replaying requests", async ({ page }) => {
  const { responses: r } = await mockPortal(page)
  const now = new Date().toISOString()
  const op = {
    id: "1",
    project: "alpha",
    service: "api",
    kind: "service",
    action: "deploy",
    environment: "dev",
    status: "Running",
    phase: "compare",
    started_at: new Date(Date.now() - 16 * 60 * 1000).toISOString(),
    updated_at: now,
    username: session.user.name,
  }
  r["/activity"] = { items: [op] }
  r["/service-operations/1"] = { op, events: [] }
  await page.goto("/activity")
  await expect(page.getByText(/Running for over 15 minutes.*GitOps/)).toBeVisible()
})

test("a recent pipeline uses the overview request without an extra catalog poll", async ({ page }) => {
  const { calls, responses: r } = await mockPortal(page)
  await page.addInitScript(() =>
    sessionStorage.setItem("portal-recent-pipeline:user", "/projects/alpha/pipelines?dag=train&env=prod"),
  )
  r["/pipelines"] = {
    counts: { Failed: 0 },
    items: [],
    selected: [{ dag: "train", project: "alpha", environment: "prod" }],
    unavailable: [],
  }
  await page.goto("/")
  await expect(page.getByRole("link", { name: /Pipeline.*train/ })).toBeVisible()
  expect(calls["/pipelines"]).toBe(1)
})
