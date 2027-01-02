import { expect, test, type Page } from "@playwright/test"
import { mockPortal, alpha } from "./portal-fixture"

const base = "/projects/alpha/workspaces"
const workspace = {
  id: "ws-one",
  name: "catalog",
  state: "Running",
  image: "python",
  starter: "fastapi",
  home: 10,
  cpu: 500,
  memory: 1024,
  gpu: 0,
}

async function setup(page: Page) {
  const { responses } = await mockPortal(page)
  responses["/projects/alpha"] = alpha
  responses[base] = { items: [workspace], images: ["python"] }
  responses[base + "/capacity"] = { fits: true }
  responses["/projects/alpha/storage-usage"] = { used: {} }
  return responses
}

test("FastAPI starter creates an independent Python workspace", async ({ page }) => {
  const responses = await setup(page)
  await page.route("**/api/v1" + base, (route) => {
    if (route.request().method() !== "POST") return route.fallback()
    responses[base] = { items: [{ ...workspace, name: "inventory" }], images: ["python"] }
    return route.fulfill({ status: 201, json: { id: workspace.id } })
  })
  await page.goto(base + "?create=workspace")
  await page.getByRole("button", { name: /FastAPI/ }).click()
  await page.locator('input[name="name"]').fill("inventory")
  await expect(page.locator('input[type="url"]')).toHaveCount(0)
  await expect(page.getByRole("button", { name: /Git repository/ })).toHaveCount(0)
  const request = page.waitForRequest((r) => r.method() === "POST" && r.url().endsWith(base))
  await page.getByRole("button", { name: "Create workspace" }).click()
  const body = (await request).postDataJSON()
  expect(body).not.toHaveProperty("repository")
  expect(body).toMatchObject({
    name: "inventory",
    starter: "fastapi",
    image: "python",
  })
  await expect(page.getByRole("button", { name: "Preview" })).toBeVisible()
  await expect(page.getByRole("button", { name: "Copy command" })).toHaveCount(0)
})

test("private preview validates the local path and remembers it across reloads", async ({ page }) => {
  await setup(page)
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto(base + "?workspace=ws-one")
  await page.getByRole("button", { name: "Preview" }).click()
  const path = page.getByPlaceholder("/docs")
  const port = page.getByLabel("Port", { exact: true })
  await port.fill("8080")
  expect(await port.evaluate((el: HTMLInputElement) => el.checkValidity())).toBe(false)
  await port.fill("5173")
  for (const bad of ["//outside", "/../admin", "/a?b", "/%2e%2e/"]) {
    await path.fill(bad)
    expect(await path.evaluate((el: HTMLInputElement) => el.checkValidity())).toBe(false)
  }
  await path.fill("/api/docs")
  await page.route("**/access/open?**", (route) =>
    route.fulfill({ json: { ticket: "test", url: "https://ide.example.test/_launch" } }),
  )
  await page.evaluate(() => {
    HTMLFormElement.prototype.submit = () => {}
  })
  const request = page.waitForRequest((r) => r.url().includes("/access/open?"))
  await page.getByRole("button", { name: "Open in new tab" }).click()
  const params = new URL((await request).url()).searchParams
  expect(params.get("port")).toBe("5173")
  expect(params.get("path")).toBe("/api/docs")
  await expect
    .poll(() => page.evaluate(() => Object.keys(localStorage).some((k) => k.includes("preview-ws-one"))))
    .toBe(true)
  await page.reload()
  await page.getByRole("button", { name: "Preview" }).click()
  await expect(path).toHaveValue("/api/docs")
  await expect(port).toHaveValue("5173")
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test("legacy Git home shows workspace measurements and no service association", async ({ page }) => {
  const responses = await setup(page)
  responses[base] = { items: [{ ...workspace, starter: "git", name: "api" }], images: ["python"] }
  responses[base + "/ws-one/usage"] = { cpu_cores: { value: 0.25 }, memory_bytes: { value: null } }
  responses["/projects/alpha/storage-usage"] = { used: { "ws-one": 2 ** 30 } }
  await page.goto(base + "?workspace=ws-one")
  await expect(page.getByText("0.25 cores / 0.5 cores")).toBeVisible()
  await expect(page.getByText("1 GiB / 10 GiB")).toBeVisible()
  await expect(page.getByText("— / 1 GiB")).toBeVisible()
  await expect(page.getByText("Open development")).toHaveCount(0)
  await expect(page.getByRole("link", { name: "Project deployments" })).toHaveAttribute(
    "href",
    "/projects/alpha/deployments",
  )
})

test("long-running filter does not stop jobs or count stopped workspaces", async ({ page }) => {
  const responses = await setup(page)
  const pods = [{ phase: "Running", started_at: new Date(Date.now() - 25 * 3600000).toISOString() }]
  responses["/workspaces/mine"] = {
    enabled: true,
    projects: {
      alpha: {
        images: ["python"],
        items: [
          { ...workspace, pods },
          { ...workspace, id: "ws-two", name: "paused", pods, state: "Stopped" },
        ],
      },
    },
  }
  await page.goto("/workspaces?state=long-running")
  await expect(page.getByText(/Check for active jobs/)).toBeVisible()
  await expect(page.getByRole("button", { name: "catalog", exact: true })).toBeVisible()
  await expect(page.getByText("paused")).toHaveCount(0)
})
