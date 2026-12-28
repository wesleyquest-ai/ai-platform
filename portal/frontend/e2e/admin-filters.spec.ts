import { test, expect } from "@playwright/test"
import { mockPortal, session } from "./portal-fixture"

test("directory separates roles, reviews group edits and opens an exact actor audit", async ({ page }) => {
  const { responses: r } = await mockPortal(page)
  r["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  r["/admin/directory"] = {
    users: [
      { id: "id-1", username: "Alex", last_login_at: "2026-03-01T12:00:00Z", roles: { alpha: "developer" } },
    ],
    more: false,
    groups: [{ name: "research", project: "alpha", subjects: ["id-1"], role: "viewer", revision: "version" }],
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
  r["/admin/groups/research/access"] = {
    revision: "version",
    members: [{ subject: "id-1", username: "Alex", remaining: "viewer" }],
  }
  r["/admin/directory/access"] = {
    username: "Alex",
    projects: [
      {
        project: "alpha",
        role: "developer",
        direct: "developer",
        groups: [{ name: "research", role: "viewer" }],
      },
    ],
  }
  await page.goto("/directory")
  await expect(page.locator('main time[datetime="2026-03-01T12:00:00Z"]')).toBeVisible()
  await page.getByRole("button", { name: "Alex", exact: true }).click()
  await expect(page.getByText("Group · research · viewer")).toBeVisible()
  await page.reload()
  await expect(page.getByText("Group · research · viewer")).toBeVisible()
  await page.getByRole("tab", { name: "Groups", exact: true }).click()
  await page.getByRole("button", { name: "Edit research" }).click()
  await expect(page.getByText(/1 retain access/)).toBeVisible()
  await page.getByRole("checkbox", { name: "Alex" }).uncheck()
  await page.getByRole("button", { name: "Save group" }).click()
  await expect(page.getByText(/0 added, 1 removed/)).toBeVisible()
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click()
  await page.getByRole("button", { name: "Cancel" }).click()
  await page.getByRole("tab", { name: "Users", exact: true }).click()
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
  await expect(nav).toContainText("Page 1")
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
