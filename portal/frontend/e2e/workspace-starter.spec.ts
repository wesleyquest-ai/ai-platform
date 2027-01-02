import { expect, test, type Page } from "@playwright/test"
import { mockPortal, alpha, session } from "./portal-fixture"

const base = "/projects/alpha/workspaces"
const repository = "https://github.com/team/catalog"
const workspace = {
  id: "ws-one",
  name: "catalog",
  state: "Running",
  image: "python",
  starter: "fastapi",
  repository,
  home: 10,
  cpu: 500,
  memory: 1024,
  gpu: 0,
}

async function setup(page: Page, owner = false) {
  const { responses } = await mockPortal(page)
  if (owner) responses["/auth/session"] = { ...session, user: { ...session.user, roles: { alpha: "owner" } } }
  responses["/projects/alpha"] = alpha
  responses[base] = { items: [workspace], images: ["python"] }
  responses[base + "/capacity"] = { fits: true }
  responses["/projects/alpha/storage-usage"] = { used: {} }
  return responses
}

test("FastAPI starter sends a credential-free repository and Python runtime", async ({ page }) => {
  const responses = await setup(page)
  await page.route("**/api/v1" + base, (route) => {
    if (route.request().method() !== "POST") return route.fallback()
    responses[base] = { items: [{ ...workspace, name: "inventory" }], images: ["python"] }
    return route.fulfill({ status: 201, json: { id: workspace.id } })
  })
  await page.goto(base + "?create=workspace")
  await page.getByRole("button", { name: /FastAPI/ }).click()
  await page.locator('input[name="name"]').fill("inventory")
  const remote = page.getByPlaceholder("https://github.com/team/my-api")
  await remote.fill("https://token@github.com/team/catalog")
  await expect(page.getByRole("button", { name: "Create workspace" })).toBeDisabled()
  await remote.fill(repository)
  const request = page.waitForRequest((r) => r.method() === "POST" && r.url().endsWith(base))
  await page.getByRole("button", { name: "Create workspace" }).click()
  expect((await request).postDataJSON()).toMatchObject({
    name: "inventory",
    starter: "fastapi",
    repository,
    image: "python",
  })
  await expect(page.getByRole("button", { name: "Copy command" })).toBeVisible()
})

test("developer gets private docs and cannot register a service", async ({ page }) => {
  await setup(page)
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto(base + "?workspace=ws-one")
  await expect(page.getByText(/Ask a project owner/)).toBeVisible()
  await expect(page.getByRole("link", { name: "Deploy to Development" })).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  const request = page.waitForRequest((r) => r.url().includes("/access/open?port=8000&docs=true"))
  await page.getByRole("button", { name: "API docs" }).click()
  await request
})

test("owner reviews the starter image before deployment", async ({ page }) => {
  const responses = await setup(page, true)
  responses["/projects/alpha/services/dev/repositories"] = {
    scope: "ghcr.io/team/",
    available: true,
    items: [],
    next: null,
  }
  await page.goto(base + "?workspace=ws-one")
  await page.getByRole("link", { name: "Deploy to Development" }).click()
  await expect(page.getByLabel("Service name")).toHaveValue("catalog")
  await expect(page.getByLabel("GitHub or GitLab repository")).toHaveValue(repository)
  await expect(page.getByLabel("Repository path")).toHaveValue("catalog")
  await expect(page.getByText(/starter includes Service CI/)).toBeVisible()
  await expect(page.getByRole("button", { name: "Check published dev image" })).toBeEnabled()
})
