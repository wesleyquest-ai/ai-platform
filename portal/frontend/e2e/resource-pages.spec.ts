import { expect, test } from "@playwright/test"
import { mockPortal, alpha, session, deployment } from "./portal-fixture"

test("one DAG stays in the list and an environment switch preserves the filtered return path", async ({
  page,
}) => {
  const { responses: r, calls } = await mockPortal(page)
  const base = "/projects/alpha/pipelines"
  r["/projects/alpha"] = alpha
  r[base] = { dags: ["train"], can_run: true, connected: true }
  r[base + "-prod"] = { dags: [], connected: true }
  r[base + "/train/runs"] = { runs: [], paused: true }
  r[base + "-prod/train/runs"] = { runs: [], paused: false }
  await page.goto(base)
  await expect(page.getByRole("button", { name: "train dev details" })).toBeVisible()
  expect(calls[base + "/train/runs"]).toBeUndefined()
  r[base + "-prod"] = { dags: ["train"], connected: true }
  await page.goto(base + "?q=train&env=dev")
  await page.getByRole("button", { name: "train dev details" }).click()
  await page.getByRole("button", { name: "PROD", exact: true }).click()
  await page.reload()
  await expect(page.getByRole("button", { name: "PROD", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  )
  await page.getByRole("button", { name: "Back to Pipelines" }).click()
  await expect(page).toHaveURL(base + "?q=train&env=dev")
  await expect(page.getByRole("button", { name: "train prod details" })).toHaveCount(0)
})

test("deployment details preserve the tab on reload and return to the same list", async ({ page }) => {
  const { responses: r } = await mockPortal(page)
  r["/deployments"] = [deployment, { ...deployment, environment: "prod", application: "api-prod" }]
  await page.goto("/deployments?q=api")
  await page.getByRole("button", { name: "api", exact: true }).click()
  await page.getByRole("button", { name: "PROD", exact: true }).click()
  await page.getByRole("tab", { name: "Releases" }).click()
  await expect(page).toHaveURL(/tab=history/)
  await page.reload()
  await expect(page.getByRole("tab", { name: "Releases" })).toHaveAttribute("aria-selected", "true")
  await page.goBack()
  await expect(page).toHaveURL("/deployments?q=api")
  await expect(page.getByRole("button", { name: "api", exact: true })).toBeVisible()
})

test("workspace deep links resolve outside the current page", async ({ page }) => {
  const { responses: r } = await mockPortal(page)
  const workspace = {
    id: "ws-one",
    name: "Research",
    state: "Stopped",
    image: "python",
    cpu: 500,
    memory: 512,
    gpu: 0,
    home: 5,
  }
  const projects = Object.fromEntries(
    Array.from({ length: 10 }, (_, i) => ["p" + i, { images: ["python"], items: [workspace] }]),
  )
  r["/workspaces/mine"] = { enabled: true, projects }
  await page.goto("/workspaces?workspaceProject=p9&workspace=ws-one")
  await expect(page.getByRole("region", { name: "Workspace details" })).toContainText("p9")
  await page.getByRole("button", { name: "Back to Workspaces" }).click()
  await expect(page).toHaveURL("/workspaces")
})

test("registry detail uses the active project binding and only displays tags and digests", async ({
  page,
}) => {
  const { responses: r, calls } = await mockPortal(page)
  r["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  const scope = "registry.example.org/team/api"
  r["/admin/registries"] = {
    revision: 1,
    projects: {},
    default: "",
    profiles: {
      images: {
        host: "registry.example.org",
        path: "team/",
        repository: "team/api",
        verified: new Date().toISOString(),
      },
    },
  }
  r["/admin/registries/projects/alpha"] = {
    dev: { scope, profile: "images" },
    prod: { scope, profile: "other" },
  }
  r["/projects/alpha/services/dev/repositories"] = { scope, items: [scope], available: true }
  r["/projects/alpha/services/dev/versions"] = {
    items: [{ tags: ["v1"], digest: "sha256:" + "a".repeat(64) }],
  }
  await page.goto("/registries")
  await page.getByRole("button", { name: "images", exact: true }).click()
  await page.getByRole("button", { name: /Image project/ }).click()
  await page.getByRole("option", { name: "alpha" }).click()
  await page.getByText("DEV · " + scope).click()
  await expect(page.getByText("v1", { exact: true })).toBeVisible()
  await expect(page.getByLabel("New image digest")).toHaveCount(0)
  expect(calls["/projects/alpha/services/prod/repositories"]).toBeUndefined()
})

test("back restores the selected row and scroll after the list refreshes", async ({ page }) => {
  const { responses: r } = await mockPortal(page)
  await page.setViewportSize({ width: 1000, height: 480 })
  r["/deployments"] = Array.from({ length: 8 }, (_, i) => ({
    ...deployment,
    service: "api-" + i,
    application: "app-" + i,
  }))
  await page.goto("/deployments")
  const target = page.getByRole("button", { name: "api-7", exact: true })
  await target.scrollIntoViewIfNeeded()
  const y = await page.evaluate(() => scrollY)
  expect(y).toBeGreaterThan(0)
  await target.click()
  await expect(page.getByRole("region", { name: "Deployment details" })).toBeVisible()
  await page.goBack()
  await expect(target).toBeFocused()
  await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(y, 0)
})
