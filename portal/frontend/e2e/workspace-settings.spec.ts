import { expect, test, type Page } from "@playwright/test"
import { mockPortal, alpha, session } from "./portal-fixture"

const base = "/projects/alpha/workspaces"
const source = {
  id: "ws-one",
  name: "training",
  state: "Stopped",
  image: "python",
  home: 20,
  cpu: 750,
  memory: 2048,
  gpu: 0,
  version: "7",
}

async function setup(page: Page) {
  const { responses } = await mockPortal(page)
  responses["/projects/alpha"] = alpha
  responses[base] = { items: [source], images: ["python"] }
  responses[base + "/capacity"] = { fits: true }
  responses["/projects/alpha/storage-usage"] = { used: {} }
  return responses
}

test("copy creates an independent workspace with a new name", async ({ page }) => {
  await setup(page)
  await page.goto(base)
  await page.getByRole("button", { name: "Actions for training" }).click()
  await page.getByRole("menuitem", { name: "Copy settings" }).click()
  await expect(page.getByText(/Files are not copied/)).toBeVisible()
  const submit = page.getByRole("button", { name: "Create workspace" })
  await page.locator('input[name="name"]').fill("training")
  await expect(submit).toBeDisabled()
  await page.locator('input[name="name"]').fill("second")
  const request = page.waitForRequest((r) => r.method() === "POST" && r.url().endsWith(base))
  await submit.click()
  expect((await request).postDataJSON()).toEqual({
    name: "second",
    image: "python",
    home: 20,
    cpu: 750,
    memory: 2048,
    gpu: 0,
  })
})

test("edit reuses home even at storage quota and saves a versioned request", async ({ page }) => {
  const responses = await setup(page)
  responses["/projects/alpha"] = {
    ...alpha,
    quotas: [
      {
        name: "project-capacity",
        entries: [
          { resource: "requests.storage", hard: "20Gi", used: "20Gi" },
          { resource: "persistentvolumeclaims", hard: "3", used: "3" },
        ],
      },
    ],
  }
  const path = base + "/ws-one/settings"
  responses[path] = { updated: true }
  await page.goto(base)
  await page.getByRole("button", { name: "Actions for training" }).click()
  await page.getByRole("menuitem", { name: "Edit settings" }).click()
  await expect(page.locator('input[name="home"]')).not.toBeEditable()
  const save = page.getByRole("button", { name: "Save settings" })
  await expect(save).toBeDisabled()
  await page.getByLabel("CPU (cores)").fill("1")
  const request = page.waitForRequest((r) => r.url().endsWith(path))
  await save.click()
  expect((await request).postDataJSON()).toEqual({
    name: "training",
    version: "7",
    image: "python",
    home: 20,
    cpu: 1000,
    memory: 2048,
    gpu: 0,
  })
  await expect(save).toHaveCount(0)
})

test("storage links stopped owner home and lists shared consumers", async ({ page }) => {
  const responses = await setup(page)
  responses["/projects/alpha/inventory/storage"] = [
    { name: "ws-one", pods: "", status: "Bound", capacity: "20Gi" },
    { name: "project-storage", pods: "api-1, api-2", status: "Bound", capacity: "30Gi" },
  ]
  responses["/projects/alpha/storage-usage"] = { used: { "ws-one": 5 * 2 ** 30 } }
  await page.goto("/projects/alpha/resources?section=storage")
  await expect(page.getByText("5 GiB · 25%")).toBeVisible()
  await page.getByText("2 pods", { exact: true }).click()
  await expect(page.getByText("api-1", { exact: true })).toBeVisible()
  await page.getByRole("link", { name: "training · Stopped" }).click()
  await expect(page.getByRole("region", { name: "Workspace details" })).toBeVisible()
})

test("group selections survive server paging", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/auth/session"] = { ...session, user: { ...session.user, admin: true } }
  await page.route("**/admin/directory?*", async (route) => {
    const first = new URL(route.request().url()).searchParams.get("page") === "1"
    const id = first ? "first" : "second"
    await route.fulfill({ json: { groups: [{name:"team",project:"alpha",subjects:[],role:"viewer",revision:"v1"}], more: first, users: [{ id, username: id, roles: {} }] } })
  })
  await page.goto("/directory")
  await page.getByRole("tab", {name:"Groups"}).click()
  await page.getByRole("button", { name: "Edit team" }).click()
  const members = page.getByRole("group", { name: /Members/ })
  await members.getByLabel("first").check()
  await members.getByRole("button", { name: "Next" }).click()
  await members.getByLabel("second").check()
  await members.getByRole("button", { name: "Previous" }).click()
  await expect(members.getByLabel("first")).toBeChecked()
  await expect(members).toContainText("Members · 2")
})

test("running pod reports its start time and rejects edit links", async ({ page }) => {
  const responses = await setup(page)
  responses[base] = {
    images: ["python"],
    items: [
      {
        ...source,
        state: "Running",
        pods: [{ phase: "Running", started_at: "2026-01-01T10:00:00Z", node_name: "node-1" }],
      },
    ],
  }
  await page.goto(base + "?workspace=ws-one")
  await expect(page.getByText(/Pod started/)).toBeVisible()
  await page.goto(base + "?create=workspace&edit=ws-one")
  await expect(page.getByText(/Workspace unavailable/)).toBeVisible()
  await expect(page.getByRole("button", { name: "Save settings" })).toHaveCount(0)
})

test("edit allows saving when quota is busy", async ({ page }) => {
  const responses = await setup(page)
  responses[base] = {
    items: [source],
    images: ["python"],
    image_info: { python: { digest: "sha256:abc", notes: "Python · Terminal" } },
  }
  await page.goto(base + "?create=workspace&edit=ws-one")
  await expect(page.getByText(/Python · Terminal/)).toBeVisible()
  await page.getByRole("button", { name: /Medium/ }).click()
  await expect(page.getByText(/Save settings now/)).toBeVisible()
  await expect(page.getByText("CPU · 0.75 cores → 2 cores")).toBeVisible()
  await expect(page.getByRole("button", { name: "Save settings" })).toBeEnabled()
})

test("pinning persists and deleting discloses home usage", async ({ page }) => {
  const responses = await setup(page)
  responses[base] = { items: [{ ...source, id: "ws-two", name: "other" }, source], images: ["python"] }
  responses["/projects/alpha/storage-usage"] = { used: { "ws-one": 2 ** 30 } }
  await page.goto(base)
  await page.getByRole("button", { name: "Pin training" }).click()
  await page.reload()
  await expect(page.getByRole("row").nth(1)).toContainText("training")
  await page.getByRole("button", { name: "Actions for training" }).click()
  await page.getByRole("menuitem", { name: "Delete" }).click()
  await expect(page.getByRole("alertdialog")).toContainText("Last measured · 1 GiB")
  await page.getByRole("button", { name: "Cancel" }).click()
})

test("delayed workspace appears in overview attention", async ({ page }) => {
  const responses = await setup(page)
  responses["/workspaces/mine"] = {
    enabled: true,
    projects: {
      alpha: {
        items: [{ ...source, state: "Starting", pods: [{ phase: "Pending", delayed: true }] }],
        images: ["python"],
      },
    },
  }
  await page.goto("/")
  await page.getByRole("link", { name: /1 workspace needs attention/ }).click()
  await page.getByRole("button", { name: "Troubleshoot" }).click()
  await expect(page.getByRole("region", { name: "Workspace details" })).toContainText(
    "Pending for at least 5 minutes",
  )
})
