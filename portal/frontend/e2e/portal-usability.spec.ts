import { expect, test } from "@playwright/test"
import { alpha, mockPortal, project, session } from "./portal-fixture"

test("blocked preferences do not prevent loading or filtering projects", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/projects"] = { demo: false, items: [{ ...project, status: "Needs attention" }] }
  await page.addInitScript(() =>
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new DOMException("Denied", "SecurityError")
      },
    }),
  )
  await page.goto("/projects")
  await page.locator("dl").getByRole("link", { name: "Needs attention", exact: true }).click()
  await expect(page).toHaveURL(/projects\?status=attention/)
  await page.getByRole("combobox", { name: "Status", exact: true }).click()
  await expect(page.getByRole("option", { name: "Needs attention (all)", exact: true })).toBeVisible()
  await expect(page.getByRole("option", { name: "Needs attention", exact: true })).toBeVisible()
})

test("long project names leave header controls accessible", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/projects"] = {
    demo: false,
    items: [{ ...project, name: "Very long project for learning and analytics" }],
  }
  responses["/projects/alpha"] = alpha
  await page.goto("/projects/alpha/resources")
  const switcher = page.getByRole("button", { name: /Switch project · Very long/ })
  await expect(switcher).toBeVisible()
  for (const width of [320, 360, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    const button = (await switcher.boundingBox())!
    const search = (await page.getByRole("button", { name: "Search portal" }).boundingBox())!
    expect(button.width).toBeGreaterThan(60)
    expect(button.x + button.width).toBeLessThanOrEqual(search.x)
  }
})

test("activity pagination fits under the admin tabs", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  responses["/activity"] = { items: [], more: true }
  await page.setViewportSize({ width: 1440, height: 768 })
  await page.goto("/activity")
  await expect(page.getByRole("button", { name: "Previous", exact: true })).toBeInViewport({ ratio: 1 })
})

test("project search sends the completed term once", async ({ page }) => {
  await mockPortal(page)
  const terms: string[] = []
  page.on("request", (request) => {
    const url = new URL(request.url())
    const term = url.searchParams.get("q")
    if (url.pathname === "/api/v1/projects" && term) terms.push(term)
  })
  await page.goto("/projects")
  const input = page.locator("main input[type=search]").first()
  await expect(input).toBeVisible()
  await page.clock.install()
  await page.clock.pauseAt(new Date(Date.now() + 2000))
  await input.pressSequentially("train")
  await expect(page).toHaveURL(/q=train/)
  expect(terms).toEqual([])
  await page.clock.resume()
  await expect.poll(() => terms).toEqual(["train"])
})

test("users can sort by recent login from mobile filters", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  responses["/admin/users"] = { users: [], more: false }
  await page.setViewportSize({ width: 360, height: 740 })
  await page.goto("/users")
  await page.getByRole("button", { name: "Filters", exact: true }).click()
  await page.getByRole("combobox", { name: "Sort users" }).click()
  const sorted = page.waitForRequest(/admin\/users\?.*sort=recent/)
  await page.getByRole("option", { name: "Last login" }).click()
  await sorted
  await expect(page).toHaveURL(/sort=recent/)
})

test("registry search matches repository scope and preserves default status", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  const profile = {
    host: "registry.example.org",
    path: "team/",
    repository: "team/api",
    realm: "",
    verified: new Date().toISOString(),
  }
  responses["/admin/registries"] = {
    revision: 1,
    projects: {},
    profiles: { images: profile, tools: { ...profile, path: "shared/" } },
    default: "images",
  }
  await page.goto("/registries")
  await page.getByRole("searchbox", { name: "Search registries" }).fill("TEAM/")
  await expect(page.getByRole("button", { name: "tools", exact: true })).toHaveCount(0)
  await expect(page.getByRole("button", { name: "images", exact: true })).toBeVisible()
  await expect(page.getByText("Default", { exact: true })).toBeVisible()
})

test("registry assignment protects unsaved edits and can be discarded", async ({ page }) => {
  const { responses: r } = await mockPortal(page)
  r["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  r["/projects/alpha"] = alpha
  r["/admin/registries"] = {
    revision: 1,
    projects: {},
    profiles: {
      images: {
        host: "registry.example.org",
        path: "team/with-a-very-long-repository-scope-in-this-project/",
      },
    },
    default: "",
  }
  r["/admin/registries/projects/alpha"] = {}
  await page.setViewportSize({ width: 320, height: 800 })
  await page.goto("/projects/alpha/settings?section=registry")
  const choice = page.getByRole("combobox", { name: "Development registry" })
  const save = page.getByRole("button", { name: "Save registry settings" })
  await expect(save).toBeDisabled()
  await choice.click()
  await expect(page.getByRole("listbox")).toBeInViewport({ ratio: 1 })
  await page.getByRole("option", { name: /images/ }).click()
  await expect(save).toBeEnabled()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
  await page.getByRole("link", { name: "Manage registries" }).click()
  const dialog = page.getByRole("alertdialog")
  await dialog.getByRole("button", { name: "Cancel" }).click()
  await expect(choice).toContainText("images")
  r["/admin/registries"] = { ...(r["/admin/registries"] as object), revision: 2 }
  await page.getByRole("button", { name: "Refresh", exact: true }).click()
  await expect(page.getByText(/Registry settings changed elsewhere/)).toBeVisible()
  await expect(choice).toContainText("images")
  await expect(save).toBeDisabled()
  await page.getByRole("button", { name: "Reset", exact: true }).click()
  await dialog.getByRole("button", { name: "Discard changes" }).click()
  await expect(save).toBeDisabled()
  await page.getByRole("link", { name: "Manage registries" }).click()
  await expect(page).toHaveURL(/\/registries$/)
})

test("changing a search on page three only fetches the new first page", async ({ page }) => {
  const { responses: r } = await mockPortal(page)
  r["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  r["/admin/users"] = { users: [], more: false }
  await page.goto("/users?page=3&q=Alex")
  await expect(page.getByRole("button", { name: "First page" })).toBeVisible()
  const requests: string[] = []
  page.on("request", (req) => {
    const url = new URL(req.url())
    if (url.pathname.endsWith("/admin/users"))
      requests.push(url.searchParams.get("q") + "/" + url.searchParams.get("page"))
  })
  await page.getByRole("searchbox", { name: "Search users" }).fill("Jamie")
  await expect(page.getByText("No matching users.")).toBeVisible()
  expect(requests).toEqual(["Jamie/1"])
})

test("project results are inert until the new search completes", async ({ page }) => {
  const { responses: r } = await mockPortal(page)
  r["/projects"] = { demo: false, items: [project], page: 1, total: 1, counts: { Healthy: 1 } }
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route("**/api/v1/projects?*", async (route) => {
    if (new URL(route.request().url()).searchParams.get("q") === "beta") {
      await gate
      await route.fulfill({ json: { demo: false, items: [], page: 1, total: 0, counts: { Healthy: 1 } } })
    } else await route.fallback()
  })
  await page.goto("/projects")
  const search = page.getByRole("searchbox", { name: "Search projects" })
  const started = page.waitForRequest(/projects\?.*q=beta/)
  await search.fill("beta")
  await started
  try {
    await expect(page.locator("[aria-busy=true][inert] tbody")).toContainText("Alpha project")
    await expect(search).toBeFocused()
  } finally {
    release()
  }
  await expect(page.getByText("No projects match these filters.")).toBeVisible()
})

test("mobile back navigation reveals restored user filters", async ({ page }) => {
  const { responses: r } = await mockPortal(page)
  r["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  r["/admin/users"] = { users: [], more: false }
  await page.setViewportSize({ width: 360, height: 740 })
  await page.goto("/users?role=viewer")
  await page.getByRole("button", { name: /Filters · 1/ }).click()
  await page.getByRole("button", { name: "Clear filters" }).click()
  await expect(page).toHaveURL(/\/users$/)
  await expect(page.getByRole("button", { name: "Filters", exact: true })).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(/\/users\?role=viewer$/)
  await expect(page.getByRole("combobox", { name: "Filter role" })).toContainText(/viewer/i)
})

test("connections distinguishes an empty environment from an unconfigured catalog", async ({ page }) => {
  const { responses: r } = await mockPortal(page)
  r["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  r["/integrations"] = {
    items: [
      {
        id: "airflow",
        name: "Airflow",
        category: "Data",
        connections: [{ project: "alpha", environment: "dev", count: 1, status: "Configured" }],
      },
    ],
  }
  r["/infrastructure/health"] = { status: "live", services: [] }
  await page.goto("/infrastructure/connections?env=prod")
  await expect(page.getByText("No connections match these filters.")).toBeVisible()
  await page.getByRole("button", { name: "Clear filters" }).click()
  await expect(page.getByRole("button", { name: "Check connection" })).toBeVisible()
})

test("admin can reach all infrastructure sections without horizontal scrolling", async ({ page }) => {
  const { responses: r } = await mockPortal(page)
  r["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  r["/integrations"] = { items: [] }
  await page.goto("/infrastructure/connections")
  const tabs = page.getByRole("tablist", { name: "Infrastructure views" })
  for (const width of [320, 360, 768, 1440]) {
    await page.setViewportSize({ width, height: 800 })
    await expect(tabs).toBeVisible()
    expect(await tabs.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBeTruthy()
  }
})
test("audit blocks inverted calendar ranges", async ({ page }) => {
  const { responses: r } = await mockPortal(page)
  r["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  r["/admin/audit"] = { items: [] }
  await page.goto("/audit?days=custom&from=2026-04-05&until=2026-04-01")
  await expect(page.getByText("Through must be on or after From.")).toBeVisible()
  await expect(page.getByRole("button", { name: "Export CSV" })).toBeDisabled()
  await page.getByLabel("Through").fill("2026-04-06")
  await expect(page.getByText("No matching events.")).toBeVisible()
})

test("unassigned users show only applied filters on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 })
  const { responses: r } = await mockPortal(page)
  r["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  r["/admin/users"] = { users: [], more: false }
  await page.goto("/users?project=alpha&role=owner&unassigned=true")
  await expect(page.getByRole("button", { name: "Filters · 1" })).toBeVisible()
  await expect(page.getByRole("button", { name: /Filter project · All projects/ })).toBeDisabled()
  await expect(page.getByRole("combobox", { name: "Filter role" })).toHaveText("All roles")
  await page.getByRole("button", { name: "No project access" }).click()
  await expect(page.getByRole("button", { name: /Filter project · All projects/ })).toBeEnabled()
})

test("a long project filter opens at the selected option", async ({ page }) => {
  const { responses: r } = await mockPortal(page)
  r["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  r["/admin/users"] = { users: [], more: false }
  const items = Array.from({ length: 40 }, (_, i) => ({ ...project, id: "lab-" + i }))
  r["/projects"] = { demo: false, items, page: 1, total: items.length, counts: { Healthy: items.length } }
  await page.goto("/users?project=lab-39")
  await expect(page.getByText("No matching users.")).toBeVisible()
  await page.getByRole("button", { name: /Filter project · lab-39/ }).click()
  await expect(page.getByRole("option", { name: "lab-39" })).toBeInViewport()
  await page.getByRole("combobox", { name: "Find Filter project" }).fill("lab-")
  await expect(page.getByRole("option", { name: "lab-0", exact: true })).toBeInViewport()
})
