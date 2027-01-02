import { expect, test, type Page } from "@playwright/test"
import { mockPortal, alpha, inventory } from "./portal-fixture"

async function showStorage(page:Page) {
  await page.getByRole("button",{name:"Columns"}).click()
  await page.getByRole("menuitemcheckbox",{name:"Home storage"}).click()
}

test("workspaces switch from five seconds to normal polling after startup", async ({ page }) => {
  await page.clock.install()
  const { calls, responses } = await mockPortal(page)
  const item = {
    id: "one",
    name: "Notebook",
    image: "ide",
    cpu: 1000,
    memory: 2048,
    gpu: 0,
    home: 1,
    state: "Starting",
  }
  responses["/workspaces/mine"] = { enabled: true, projects: { alpha: { items: [item], images: [] } } }
  responses["/projects/alpha/storage-usage"] = { used: { one: 2 ** 31 } }
  await page.goto("/workspaces")
  await expect(page.getByText("Starting", { exact: true })).toBeVisible()
  expect(calls["/projects/alpha/storage-usage"]).toBeUndefined()
  await showStorage(page)
  await expect(page.getByRole("columnheader", { name: "Home requested" })).toBeVisible()
  await expect(page.getByRole("cell", { name: "1 GiB", exact: true })).toBeVisible()
  await expect(page.getByRole("columnheader", { name: "Home used" })).toBeVisible()
  await expect(page.getByRole("row").filter({ hasText: "Notebook" }).locator("td").nth(5)).toHaveText("2 GiB")
  item.state = "Running"
  await page.clock.fastForward(5_500)
  await expect(page.getByRole("button", { name: "Open IDE" })).toBeVisible()
  await page.clock.fastForward(5_500)
  expect(calls["/workspaces/mine"]).toBe(2)
  await page.clock.fastForward(25_000)
  await expect.poll(() => calls["/workspaces/mine"]).toBe(3)
})

test("workspace action sends one POST and shows validation details without retrying", async ({ page }) => {
  const { responses } = await mockPortal(page)
  const item = {
    id: "one",
    name: "Notebook",
    image: "ide",
    cpu: 1000,
    memory: 2048,
    gpu: 0,
    home: 1,
    state: "Stopped",
  }
  responses["/workspaces/mine"] = { enabled: true, projects: { alpha: { items: [item], images: [] } } }
  const methods: string[] = []
  await page.route("**/api/v1/projects/alpha/workspaces/one/start", (route) => {
    methods.push(route.request().method())
    return route.fulfill({ status: 422, json: { detail: [{ loc: ["body", "cpu"], msg: "Quota exceeded" }] } })
  })
  await page.goto("/workspaces")
  await page.getByRole("button", { name: "Start", exact: true }).click()
  await expect(page.getByRole("alert")).toContainText("cpu · Quota exceeded")
  expect(methods).toEqual(["POST"])
})

test("member can start creation from home and see quota and placement separately", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/workspaces/mine"] = { enabled: true, projects: { alpha: inventory } }
  responses["/projects/alpha"] = alpha
  responses["/projects/alpha/workspaces"] = inventory
  responses["/projects/alpha/workspaces/capacity"] = { fits: false }
  await page.goto("/")
  await expect(page.getByRole("heading", { name: "Overview", exact: true })).toBeVisible()
  await expect(page.getByText("Register service")).toHaveCount(0)
  await page.setViewportSize({ width: 320, height: 780 })
  await page.getByRole("link", { name: "New workspace" }).click()
  await expect(page.getByText(/No single node currently/)).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
  await expect(page.getByRole("button", { name: /Medium/ })).toBeDisabled()
  await page.getByRole("button", { name: /Custom/ }).click()
  await page.getByLabel("CPU (cores)").fill("2")
  await expect(page.getByText("CPU · Requested 2 cores · Available 1.5 cores")).toBeVisible()
  await expect(page.getByText(/contact your administrator/)).toBeVisible()
  const submit = page.getByRole("button", { name: "Create workspace" })
  await expect(submit).toBeDisabled()
  responses["/projects/alpha/workspaces/capacity"] = { fits: true }
  await page.getByLabel("CPU (cores)").fill("1.5")
  await expect(page.getByText(/appear to fit on one node/)).toBeVisible()
  await expect(submit).toBeEnabled()
  await page.getByLabel("Home (GiB)").fill("81")
  await expect(page.getByText("Storage · Requested 81 GiB · Available 80 GiB")).toBeVisible()
  await expect(submit).toBeDisabled()
  await page.getByLabel("Home (GiB)").fill("80")
  await expect(page.getByText("Remaining after creation")).toBeVisible()
  const capacity = page.getByRole("region", { name: "Project capacity" })
  await expect(capacity.getByRole("row", { name: /CPU/ })).toContainText("0 cores")
  await expect(capacity.getByRole("row", { name: /Memory/ })).toContainText("6 GiB")
  await expect(capacity.getByRole("row", { name: /Storage/ })).toContainText("0 GiB")
  await page.getByPlaceholder("model-research").fill("demo")
  const submitted = page.waitForRequest((req) => req.method() === "POST" && req.url().endsWith("/workspaces"))
  await submit.click()
  expect((await submitted).postDataJSON()).toEqual({
    name: "demo",
    image: "python",
    cpu: 1500,
    memory: 1024,
    home: 80,
    gpu: 0,
  })
})

test("workspace troubleshooting keeps technical reasons and fits mobile", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  const { responses } = await mockPortal(page)
  responses["/workspaces/mine"] = {
    enabled: true,
    projects: {
      alpha: {
        images: ["python"],
        items: [
          {
            id: "w",
            name: "Training",
            image: "python",
            cpu: 500,
            memory: 1024,
            home: 10,
            gpu: 0,
            state: "Starting",
            pods: [{ phase: "Pending", reason: "Unschedulable", causes: ["memory"] }],
          },
        ],
      },
    },
  }
  await page.goto("/workspaces")
  await expect(page.getByText(/scheduler reported insufficient memory/)).toBeVisible()
  await page.getByText("Technical details").click()
  await expect(page.getByText("Unschedulable")).toBeVisible()
  await expect(page.getByRole("link", { name: "Troubleshoot" })).toHaveAttribute("href", /section=events/)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
})

test("workspace filters, disk measurements and personal display preference", async ({ page }) => {
  const { responses, calls } = await mockPortal(page)
  const item = { name: "studio", id: "w", state: "Running", home: 10, cpu: 1000, memory: 2048, image: "ide" }
  responses["/workspaces/mine"] = {
    enabled: true,
    projects: {
      alpha: {
        images: ["ide"],
        items: [
          item,
          {
            ...item,
            name: "blocked",
            id: "b",
            state: "Starting",
            pods: [{ reason: "Unschedulable", phase: "Pending" }],
          },
        ],
      },
    },
  }
  responses["/projects/alpha/storage-usage"] = { used: { w: 0 } }
  await page.goto("/workspaces")
  await showStorage(page)
  await expect(page.getByText("0 GiB",{exact:true})).toBeVisible()
  await page.getByRole("button", { name: /Issues 1/ }).click()
  await expect(page.getByText("studio")).toHaveCount(0)
  await expect(page.getByText("Troubleshoot")).toBeVisible()
  await page.getByRole("button", { name: "Hide resources" }).click()
  await page.reload()
  await page.goto("/workspaces")
  await expect(page.getByRole("button", { name: /Issues 1/ })).toHaveAttribute("aria-pressed", "true")
  await expect(page.getByRole("button", { name: "Show resources" })).toBeVisible()
  await expect(page.getByText("Home used")).toHaveCount(0)
  expect(calls["/projects/alpha/storage-usage"]).toBe(1)
})

test("only visible project groups request disk measurements", async ({ page }) => {
  const { responses, calls } = await mockPortal(page)
  const projects = Object.fromEntries(
    Array.from({ length: 9 }, (_, i) => {
      const id = "project-" + i
      responses["/projects/" + id + "/storage-usage"] = {}
      return [
        id,
        {
          images: ["ide"],
          items: [{ id: "one", name: "IDE " + i, home: 5, cpu: 500, memory: 512, image: "ide", state: "Stopped" }],
        },
      ]
    }),
  )
  responses["/workspaces/mine"] = { enabled: true, projects }
  await page.goto("/workspaces")
  await expect(page.getByRole("button", { name: "Actions for IDE 7" })).toBeVisible()
  await showStorage(page)
  expect(calls["/projects/project-8/storage-usage"]).toBeUndefined()
  await page.getByRole("button", { name: "Next" }).click()
  await expect(page.getByRole("button", { name: "Actions for IDE 8" })).toBeVisible()
  await expect.poll(() => calls["/projects/project-8/storage-usage"]).toBe(1)
})

test("workspace actions are isolated, sortable and directly searchable", async ({ page }) => {
  const { responses } = await mockPortal(page)
  const one = { id: "one", name: "analysis", state: "Stopped", cpu: 2000, memory: 4096, home: 10, image: "python" }
  responses["/workspaces/mine"] = {
    enabled: true,
    projects: { alpha: { images: ["python"], items: [one, { ...one, id: "two", cpu: 1000, name: "notebook" }] } },
  }
  responses["/projects/alpha/storage-usage"] = { used: { one: 123, two: 9 * 2 ** 30 } }
  responses["/me/projects"] = { alpha: { favorite: true } }
  let finish!: () => void
  const pending = new Promise<void>((resolve) => {
    finish = resolve
  })
  await page.route("**/projects/alpha/workspaces/one/start", async (route) => {
    await pending
    await route.fulfill({ json: {} })
  })
  await page.goto("/workspaces")
  const table = page.getByRole("table")
  await table.getByRole("button", { name: "CPU" }).click()
  await expect(table.getByRole("row").nth(1)).toContainText("notebook")
  await page.reload()
  await expect(table.getByRole("row").nth(1)).toContainText("notebook")
  const first = table.getByRole("row").filter({ hasText: "analysis" })
  try {
    await first.getByRole("button", { name: "Start" }).click()
    await expect(first.getByRole("button", { name: "Start" })).toBeDisabled()
    await expect(table.getByRole("row").nth(1).getByRole("button", { name: "Start" })).toBeEnabled()
  } finally {
    finish()
  }
  await page.keyboard.press("Control+k")
  const search = page.getByRole("dialog")
  await expect(search.getByText("Favorites & recent")).toBeVisible()
  await expect(search.getByText("Register service")).toHaveCount(0)
  await search.getByRole("textbox").fill("notebook")
  await search.getByRole("link", { name: /notebook/ }).click()
  await expect(page.getByRole("region", { name: "Workspace details" })).toContainText("Resource usage")
  await expect(page.getByText(/Review large files/)).toBeVisible()
  await expect(page).toHaveURL(/workspace=two/)
  await page.keyboard.press("Escape")
  await expect(page.getByRole("region", { name: "Workspace details" })).toHaveCount(0)
})

test("workspace creation guards navigation and closes after a successful save", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/projects/alpha"] = alpha
  responses["/projects/alpha/workspaces"] = inventory
  responses["/projects/alpha/workspaces/capacity"] = { fits: true }
  await page.goto("/projects/alpha/workspaces?create=workspace")
  const field = page.getByPlaceholder("model-research")
  await page.getByRole("button", { name: /Custom/ }).click()
  await page.getByLabel("Memory (GiB)").fill("4")
  await field.fill("training")
  await page.getByRole("button", { name: "Cancel", exact: true }).click()
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click()
  await expect(field).toHaveValue("training")
  await page.getByRole("button", { name: "Create workspace" }).click()
  await expect(field).toHaveCount(0)
  await expect(page.getByRole("alertdialog")).toHaveCount(0)
  await expect(page).toHaveURL(/alpha\/workspaces$/)
  await page.goto("/projects/alpha/workspaces?create=workspace")
  await expect(page.getByText(/Last used settings/)).toBeVisible()
  await expect(field).toHaveValue("")
  await expect(page.locator('input[name="memory"]')).toHaveValue("4")
  await field.fill("next")
  await page.getByRole("button",{name:"Reset to defaults"}).click()
  await expect(field).toHaveValue("next")
  await expect(page.getByRole("button",{name:/Small/})).toHaveAttribute("aria-pressed","true")
  await expect(page.getByText(/1 GiB memory · 10 GiB home/)).toBeVisible()
})

test("blocked workspace links to storage without hiding pod events", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/workspaces/mine"] = {
    enabled: true,
    projects: {
      alpha: {
        images: ["python"],
        items: [
          {
            id: "w",
            name: "Lab",
            image: "python",
            cpu: 500,
            memory: 1024,
            home: 10,
            gpu: 0,
            state: "Starting",
            pods: [{ phase: "Pending", reason: "Unschedulable", causes: ["storage"] }],
          },
        ],
      },
    },
  }
  await page.goto("/workspaces")
  await expect(page.getByRole("link", { name: "Check storage" })).toHaveAttribute(
    "href",
    "/projects/alpha/resources?section=storage",
  )
  await page.getByRole("button", { name: "Troubleshoot" }).click()
  await expect(page.getByRole("link", { name: "Troubleshoot" })).toHaveAttribute("href", /section=events/)
})

test("workspace preview enforces CPU limits even when request quota has room", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/workspaces/mine"] = { enabled: true, projects: { alpha: inventory } }
  responses["/projects/alpha/workspaces"] = inventory
  responses["/projects/alpha/workspaces/capacity"] = { fits: true }
  responses["/projects/alpha"] = {
    ...alpha,
    quotas: [
      {
        name: "project-capacity",
        entries: [...alpha.quotas[0].entries, { resource: "limits.cpu", hard: "2", used: "1750m" }],
      },
    ],
  }
  await page.goto("/")
  await page.getByRole("link", { name: "New workspace" }).click()
  await expect(page.getByText("CPU limit · Requested 0.5 cores · Available 0.25 cores")).toBeVisible()
  const button = page.getByRole("button", { name: "Create workspace" })
  await expect(button).toBeDisabled()
  await page.getByRole("button", { name: /Custom/ }).click()
  await page.getByLabel("CPU (cores)").fill("0.25")
  await expect(button).toBeEnabled()
  await expect(page.getByRole("row", { name: /CPU limit/ })).toContainText("0 cores")
})
