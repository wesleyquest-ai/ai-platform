import { test, expect } from "@playwright/test"
import { mockPortal, session } from "./portal-fixture"

test("directory separates roles, reviews group edits and opens an exact actor audit", async ({ page }) => {
  const { responses: r } = await mockPortal(page)
  r["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  r["/admin/directory"] = {
    users: [{ id: "id-1", username: "Alex", roles: { alpha: "developer" } }],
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
        changes: { operation: "op-1", environment: "dev" },
      },
    ],
  }
  await page.goto("/directory")
  await page.getByRole("button", { name: "Groups", exact: true }).click()
  await page.getByRole("button", { name: "Edit research" }).click()
  await page.getByRole("checkbox", { name: "Alex" }).uncheck()
  await page.getByRole("button", { name: "Save group" }).click()
  await expect(page.getByText(/0 added, 1 removed/)).toBeVisible()
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click()
  await page.getByRole("button", { name: "Cancel" }).click()
  await page.getByRole("button", { name: "Users", exact: true }).click()
  await page.locator('a[href="/audit?actor=id-1"]').click()
  await expect(page.getByText("Actor · Alex")).toBeVisible()
  await page.getByRole("combobox", { name: "Time range" }).click()
  await page.getByRole("option", { name: "Last 7 days" }).click()
  await expect(page).toHaveURL(/actor=id-1&days=7/)
  await page.reload()
  await page.getByText("pipeline · pause").click()
  await expect(page.getByRole("link", { name: /View activity/ })).toHaveAttribute(
    "href",
    "/activity?operation=op-1",
  )
  await page.getByRole("button", { name: "Clear filters" }).click()
  await expect(page).toHaveURL("/audit")
})
