import { expect, test } from "@playwright/test"
import { mockPortal, session } from "./portal-fixture"

test("SSO returns to the requested route with its query and fragment", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/auth/session"] = { status: "signed_out", user: null }
  const target = "/projects?view=all&sort=name#alpha"
  await page.route("**/api/v1/auth/login?*", route => {
    const query = new URL(route.request().url()).searchParams
    expect(query.get("auto")).toBe("1")
    expect(query.get("returnTo")).toBe(target)
    responses["/auth/session"] = session
    return route.fulfill({ status: 302, headers: { location: target } })
  })
  await page.goto(target)
  await expect(page.getByRole("link", { name: /Alpha project/ })).toBeVisible()
  await expect(page).toHaveURL(target)
})

test("a missing session after callback stops automatic redirects", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/auth/session"] = { status: "signed_out", user: null }
  let attempts = 0
  await page.route("**/api/v1/auth/login?*", route => {
    attempts++
    return route.fulfill({ status: 302, headers: { location: "/projects" } })
  })
  await page.goto("/projects")
  await expect(page.getByRole("alert")).toContainText("Sign-in could not be completed")
  expect(attempts).toBe(1)
})

for (const reason of ["failed", "unavailable", "logout"]) {
  test(reason + " requires an explicit retry", async ({ page }) => {
    const { responses, calls } = await mockPortal(page)
    responses["/auth/session"] = { status: "signed_out", user: null, logged_out: reason === "logout" }
    await page.goto(reason === "logout" ? "/projects" : "/?auth=" + reason + "&returnTo=%2Fprojects")
    await expect(page.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/api/v1/auth/login?returnTo=%2Fprojects")
    expect(calls["/auth/login"]).toBeUndefined()
  })
}

test("SSO waits until the tab is visible", async ({ page }) => {
  const { responses, calls } = await mockPortal(page)
  responses["/auth/session"] = { status: "signed_out", user: null }
  await page.addInitScript(() => Object.defineProperty(document, "hidden", { configurable: true, value: true }))
  await page.goto("/projects")
  await expect(page.getByText("Connecting to Keycloak…")).toBeAttached()
  expect(calls["/auth/login"]).toBeUndefined()
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { value: false })
    document.dispatchEvent(new Event("visibilitychange"))
  })
  await expect(page).toHaveURL(/\/api\/v1\/auth\/login\?returnTo=%2Fprojects&auto=1$/)
})

test("SSO can recover a new expiration after a stable session", async ({ page }) => {
  await page.clock.install()
  const { responses } = await mockPortal(page)
  await page.addInitScript(() => sessionStorage.setItem("portal-login-attempt", String(Date.now())))
  await page.goto("/projects")
  await expect(page.getByRole("link", { name: /Alpha project/ })).toBeVisible()
  await page.clock.fastForward(11_000)
  responses["/auth/session"] = { status: "signed_out", user: null }
  await page.clock.fastForward(21_000)
  await expect(page).toHaveURL(/\/api\/v1\/auth\/login\?returnTo=%2Fprojects&auto=1$/)
})
