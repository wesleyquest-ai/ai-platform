import { expect, test } from "@playwright/test"

test("only user input extends the session and activity is throttled", async ({ page }) => {
  await page.clock.install()
  let checks = 0
  let activity = 0
  await page.route("**/api/v1/**", route => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith("/auth/activity")) {
      expect(route.request().method()).toBe("POST")
      activity++
      return route.fulfill({ status: 204 })
    }
    if (path.endsWith("/auth/session")) {
      checks++
      return route.fulfill({ json: { status: "authenticated", user: {
        id: "tester", name: "Tester", admin: false, projects: [], roles: {},
      } } })
    }
    return route.fulfill({ status: 404 })
  })
  await page.goto("/")
  await expect(page.locator("#main-content")).toBeVisible()
  await page.clock.fastForward(61_000)
  await expect.poll(() => checks).toBeGreaterThan(1)
  await page.evaluate(() => document.dispatchEvent(new KeyboardEvent("keydown")))
  expect(activity).toBe(0)
  await page.keyboard.press("Tab")
  await expect.poll(() => activity).toBe(1)
  await page.keyboard.press("Tab")
  await page.clock.fastForward(61_000)
  expect(activity).toBe(1)
  await page.keyboard.press("Tab")
  await expect.poll(() => activity).toBe(2)
})
