import { test, expect } from "@playwright/test"
import { alpha, mockPortal, session } from "./portal-fixture"

test("users shows project roles and opens an exact actor audit", async ({ page }) => {
  const { responses: r } = await mockPortal(page)
  r["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  r["/admin/users"] = {
    users: [
      { id: "id-1", username: "Alex", last_login_at: "2026-03-01T12:00:00Z", roles: { alpha: "developer" } },
    ],
    more: false,
  }
  r["/admin/audit"] = {
    items: [
      {
        id: "p-1",
        actor: "id-1",
        username: "Alex",
        category: "pipeline",
        action: "pause",
        project: "alpha",
        target: "alpha-train",
        occurred_at: new Date().toISOString(),
        changes: { operation: "op-1", environment: "dev", state: "verified" },
      },
    ],
  }
  await page.goto("/users")
  await expect(page.locator('main time[datetime="2026-03-01T12:00:00.000Z"]')).toBeVisible()
  await page.getByRole("button", { name: "Alex", exact: true }).click()
  await expect(page.getByRole("region", { name: "Project roles" })).toContainText("developer")
  await page.reload()
  await expect(page.locator('a[href="/projects/alpha/members?q=Alex"]')).toBeVisible()
  await page.getByRole("button", { name: "Actions for Alex" }).click()
  await page.locator('a[href="/audit?actor=id-1"]').click()
  await expect(page.getByText("Actor · Alex")).toBeVisible()
  await page.getByRole("combobox", { name: "Time range" }).click()
  await page.getByRole("option", { name: "Last 7 days" }).click()
  await expect(page).toHaveURL(/actor=id-1&days=7/)
  await page.reload()
  await expect(page.locator("summary").getByText("Succeeded")).toBeVisible()
  await page.getByText("Pause pipeline").click()
  await expect(page).toHaveURL(/expanded=p-1/)
  await page.reload()
  await expect(page.getByRole("link", { name: /View activity/ })).toHaveAttribute(
    "href",
    "/activity?operation=op-1",
  )
  await page.getByRole("button", { name: "Clear filters" }).click()
  await expect(page).toHaveURL("/audit")
})

test("audit event links open the diff and export the selected event", async ({ page }) => {
  const { responses: r } = await mockPortal(page)
  r["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  r["/admin/audit"] = {
    users: { u: "Alex" },
    items: [
      {
        id: "42",
        category: "group",
        action: "update",
        target: "analytics",
        actor: "op",
        username: "Jamie",
        occurred_at: new Date().toISOString(),
        changes: { before: { role: "viewer", subjects: [] }, after: { role: "viewer", subjects: ["u"] } },
      },
    ],
  }
  await page.goto("/audit?event=42")
  await expect(page.getByText("Added · 1")).toBeVisible()
  await expect(page.getByText("Alex", { exact: true })).toBeVisible()
  await expect(page.getByText("viewer", { exact: false })).toHaveCount(0)
  await page.route("**/admin/audit?**export=true", (route) =>
    route.fulfill({ contentType: "text/csv", body: "id\n42" }),
  )
  const exported = page.waitForRequest((req) => req.url().includes("export=true"))
  const download = page.waitForEvent("download")
  await page.getByRole("button", { name: "Export CSV" }).click()
  expect(new URL((await exported).url()).searchParams.get("event")).toBe("42")
  expect((await download).suggestedFilename()).toBe("audit.csv")
})

test("audit pagination shows the event range and resets when the page size changes", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  const event = {
    id: "event-a",
    category: "project",
    action: "create",
    target: "alpha",
    username: "Alex",
    actor: "a",
    changes: {},
    occurred_at: new Date().toISOString(),
  }
  responses["/admin/audit"] = {
    items: Array.from({ length: 10 }, (_, i) => ({ ...event, id: String(i) })),
    more: true,
  }
  await page.goto("/audit?days=7&size=10")
  const nav = page.getByRole("navigation", { name: "Audit pagination", exact: true })
  await expect(nav).toContainText("1–10 events")
  await expect(nav.getByRole("button", { name: "Previous" })).toBeDisabled()
  responses["/admin/audit"] = { items: [event], more: false }
  await page
    .getByRole("navigation", { name: "Audit pagination footer" })
    .getByRole("button", { name: "Next" })
    .click()
  await expect(nav).toContainText("11–11 events")
  await expect(page).toHaveURL(/boundary_id=9&direction=older/)
  await expect(nav.getByRole("button", { name: "Next" })).toBeDisabled()
  await nav.getByRole("combobox").click()
  await page.getByRole("option", { name: "50 per page" }).click()
  await expect(nav).toContainText("1–1 events")
  await expect(nav.getByRole("button", { name: "Next" })).toHaveCount(0)
  await expect(page).toHaveURL(/audit\?days=7&size=50$/)
})

test("audit hides optional filters and includes the last local calendar day", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  responses["/admin/audit"] = { items: [], more: false }
  await page.goto("/audit?days=custom")
  await expect(page.getByRole("combobox", { name: "Event type" })).toHaveCount(0)
  await page.getByLabel("From", { exact: true }).fill("2026-03-01")
  const request = page.waitForRequest(
    (req) => req.url().includes("/admin/audit?") && req.url().includes("&end="),
  )
  await page.getByLabel("Through").fill("2026-03-02")
  const query = new URL((await request).url()).searchParams
  const dates = await page.evaluate(() => [1, 3].map((d) => new Date(2026, 2, d).toISOString()))
  expect([query.get("start"), query.get("end")]).toEqual(dates)
  await page.getByRole("button", { name: "Filters", exact: true }).click()
  await expect(page.getByRole("combobox", { name: "Event type" })).toBeVisible()
})

test("permission history follows the subject and users can open a filtered membership", async ({ page }) => {
  const { responses: r, calls } = await mockPortal(page)
  r["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  r["/admin/users"] = {
    users: [{ id: "alex-id", username: "Alex", roles: { alpha: "viewer" } }],
    more: false,
  }
  r["/admin/audit"] = { items: [], users: { "alex-id": "Alex" } }
  r["/projects/alpha"] = alpha
  r["/admin/projects/alpha/members"] = [{ id: "alex-id", username: "Alex", role: "viewer" }]
  await page.goto("/users?project=alpha")
  await expect(page.getByRole("cell", { name: "Viewer" })).toBeVisible()
  await page.getByRole("button", { name: "Actions for Alex" }).click()
  const history = page.waitForRequest(
    (req) =>
      req.url().includes("/admin/audit?") && new URL(req.url()).searchParams.get("subject") === "alex-id",
  )
  await page.getByRole("menuitem", { name: "Permission history" }).click()
  await history
  await expect(page.getByText("Permission history · Alex")).toBeVisible()
  await page.goBack()
  await page.getByRole("button", { name: "Alex", exact: true }).click()
  await page.getByRole("region", { name: "Project roles" }).getByRole("link").click()
  await expect(page.getByRole("searchbox", { name: "Search members" })).toHaveValue("Alex")
  expect(calls["/admin/users/access"] ?? 0).toBe(0)
  await page.getByRole("button", { name: "Actions for Alex" }).click()
  await page.getByRole("menuitem", { name: "Remove member" }).click()
  await expect(page.getByRole("alertdialog")).toContainText("Remove Alex")
})

for (const admin of [true, false]) {
  test(
    (admin ? "admin searches accounts" : "owner adds by exact name") + " in the member dialog",
    async ({ page }) => {
      const { responses: r, calls } = await mockPortal(page)
      r["/auth/session"] = { ...session, user: { ...session.user, admin, roles: { alpha: "owner" } } }
      r["/projects/alpha"] = alpha
      r["/admin/users"] = { users: [{ id: "b", username: "Bob", roles: {} }], more: false }
      r["/admin/projects/alpha/members"] = []
      await page.goto("/projects/alpha/members")
      await page.getByRole("button", { name: "Add member" }).click()
      const dialog = page.getByRole("dialog")
      await dialog.getByRole("textbox").fill(admin ? "Bo" : "Bob")
      if (admin) await dialog.getByRole("button", { name: "Bob" }).click()
      const request = page.waitForRequest(
        (req) => req.method() === "POST" && req.url().endsWith("/alpha/members"),
      )
      await dialog.getByRole("button", { name: "Add member" }).click()
      expect((await request).postDataJSON()).toEqual({ action: "add", username: "Bob", role: "viewer" })
      await expect(page.getByText("Added Bob as viewer.")).toBeVisible()
      if (!admin) expect(calls["/admin/users"] ?? 0).toBe(0)
    },
  )
}
