import { expect, test, type Page } from "@playwright/test"
import { mockPortal, alpha, session, inventory, deployment } from "./portal-fixture"
const refresh = (page: Page) => page.getByRole("button", { name: "Refresh", exact: true })

test("mobile deployment detail closes without reopening on back", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 })
  await mockPortal(page)
  await page.goto("/projects")
  await expect(page.getByRole("link", { name: /Alpha project/ })).toBeVisible()
  await page.goto("/deployments")
  await page.getByRole("button", { name: "api", exact: true }).click()
  await expect(page.getByRole("region", { name: "Deployment details" })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page).toHaveURL(/\/deployments$/)
  await page.goBack()
  await expect(page).toHaveURL(/\/projects$/)
  await expect(page.getByRole("region", { name: "Deployment details" })).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
})

test("project quota and owner service registration are accessible from the project", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/auth/session"] = { ...session, user: { ...session.user, roles: { alpha: "owner" } } }
  responses["/projects/alpha"] = alpha
  responses["/projects/alpha/production"] = { configured: false }
  responses["/projects/alpha/workspaces"] = inventory
  await page.goto("/projects/alpha")
  await expect(page.getByText("20 GiB / 100 GiB")).toBeVisible()
  await page.getByRole("link",{name:"Development",exact:true}).click()
  await page.getByText(/Quota details/).click()
  await expect(page.getByRole("cell",{name:"1.5 cores",exact:true})).toBeVisible()
  await page.getByRole("link",{name:/^storage$/i}).click()
  await expect(page.getByText("80 GiB available")).toBeVisible()
  await page.goto("/deployments")
  await page.getByRole("link", { name: "Register service" }).click()
  await expect(page.getByRole("region",{name:"Service registration details"})).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("region",{name:"Service registration details"})).toHaveCount(0)
  await expect(page).toHaveURL(/\/projects\/alpha\/deployments$/)
})

test("registration uses the active repository, keeps the chosen tag and resets across environments", async ({
  page,
}) => {
  const { responses } = await mockPortal(page)
  responses["/auth/session"] = { ...session, user: { ...session.user, roles: { alpha: "owner" } } }
  responses["/projects/alpha"] = { ...alpha, production: true }
  responses["/projects/alpha/production"] = { configured: true, namespace: "alpha-prod", status: "Healthy" }
  const dev = "/projects/alpha/services/dev"
  const prod = "/projects/alpha/services/prod"
  const repo = "registry.example.org/team/demo"
  const digest = "sha256:" + "a".repeat(64)
  responses[dev + "/repositories"] = { scope: repo, items: [repo], available: true, next: null }
  responses[dev + "/versions"] = { items: [{ digest, tags: ["latest", "v1"] }], next: null }
  responses[prod + "/repositories"] = {
    scope: "private.example.org/team/",
    items: ["private.example.org/team/api"],
    available: true,
    next: null,
  }
  responses[prod + "/versions"] = { items: [{ digest, tags: ["stable"] }], next: null }
  await page.setViewportSize({ width: 360, height: 780 })
  await page.goto("/projects/alpha/deployments?create=service")
  await page.getByRole("button", {name:/Medium.*512 MiB/}).click()
  await page.getByRole("button", {name:"Custom",exact:true}).click()
  await expect(page.getByLabel("CPU per pod (cores)")).toHaveValue("0.5")
  await expect(page.getByLabel("Memory per pod (GiB)")).toHaveValue("0.5")
  await page.getByLabel("Replicas", {exact:true}).fill("4")
  await expect(page.getByText(/Exceeds project quota/)).toBeVisible()
  await expect(page.getByRole("button",{name:"Review registration"})).toBeDisabled()
  await page.getByLabel("Replicas", {exact:true}).fill("2")
  await expect(page.getByText(/Exceeds project quota/)).toHaveCount(0)
  await expect(page.getByText(repo, { exact: true })).toBeVisible()
  await page.getByRole("button", { name: /^v1/ }).click()
  await expect(page.getByText("Selected tag · v1")).toBeVisible()
  await expect(page.getByLabel("New image digest")).toHaveValue(digest)
  const git = page.getByLabel(/Git repository/)
  await expect(git).toBeHidden()
  await page.getByText("Git repository, variables & secrets", { exact: true }).click()
  await expect(git).toBeVisible()
  expect(await page.getByRole("region",{name:"Service registration details"}).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBeTruthy()
  await page.getByRole("combobox", { name: "Environment", exact: true }).last().click()
  await page.getByRole("option", { name: "Production" }).click()
  await page.getByRole("button",{name:"/health",exact:true}).click()
  await expect(page.getByLabel("HTTP readiness path")).toHaveValue("/health")
  await expect(page.getByLabel("New image digest")).toHaveCount(0)
  await page.getByRole("button", { name: /Choose image repository/ }).click()
  await page.getByRole("option", { name: "private.example.org/team/api" }).click()
  await expect(page.getByRole("button", { name: /^stable/ })).toBeVisible()
  await expect(page.getByLabel("New image digest")).toHaveValue("")
})

test("registration accepts a relative path when catalog access is denied", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/auth/session"] = { ...session, user: { ...session.user, roles: { alpha: "owner" } } }
  responses["/projects/alpha"] = alpha
  responses["/projects/alpha/production"] = { configured: false }
  responses["/projects/alpha/services/dev/repositories"] = {
    scope: "registry.example.org/team/",
    items: [],
    available: false,
    next: null,
  }
  responses["/projects/alpha/services/dev/versions"] = { items: [], next: null }
  await page.goto("/projects/alpha/deployments?create=service")
  await page.getByLabel("Repository path").fill("nested/api")
  const request = page.waitForRequest((req) => req.url().includes("/versions?"))
  await page.getByRole("button", { name: "Browse versions" }).click()
  expect(new URL((await request).url()).searchParams.get("repository")).toBe(
    "registry.example.org/team/nested/api",
  )
  await page.getByLabel("New image digest").fill("sha256:" + "a".repeat(64))
  await page.getByLabel("Repository path").fill("nested/other")
  await expect(page.getByLabel("New image digest")).toHaveValue("")
})

test("deployment triage opens production and requests previous logs for the affected pod", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/auth/session"] = { ...session, user: { ...session.user, roles: { alpha: "owner" } } }
  const dev = { ...deployment, managed: true, production_configured: true }
  const prod = {
    ...dev,
    application: "alpha-api-prod",
    environment: "prod",
    health: "Degraded",
    ready: 1,
    desired: 2,
    rollout: {
      updated: 2,
      available: 1,
      issues: [],
      events: [],
      replicas: [],
      pods: [
        { name: "pod-a", is_ready: true },
        { name: "pod-b", is_ready: false, reason: "CrashLoopBackOff", restarts: 3 },
      ],
    },
  }
  responses["/deployments"] = [{ ...deployment, service: "other", application: "other-dev" }, dev, prod]
  responses["/projects/alpha/pods/pod-b/logs"] = { containers: ["app"], container: "app", text: "Crash report" }
  await page.goto("/deployments")
  const row = page.getByRole("row").nth(1)
  await expect(row).toContainText("Degraded · 1/2 ready")
  await expect(row.getByText("Promote")).toHaveCount(0)
  await row.getByRole("button", { name: "Inspect" }).click()
  await expect(page).toHaveURL(/release=alpha-api-prod/)
  const dialog = page.getByRole("region", { name: "Deployment details" })
  const request = page.waitForRequest((req) => req.url().includes("/pods/pod-b/logs?"))
  await expect(dialog.getByRole("region", { name: "Deployment diagnosis" })).toContainText("pod-b · Restarts 3")
  await dialog.getByRole("button", { name: "Previous logs" }).click()
  const params = new URL((await request).url()).searchParams
  expect(params.get("previous")).toBe("true")
  expect(params.get("environment")).toBe("prod")
  await expect(dialog.getByText("Crash report")).toBeVisible()
  await dialog.getByRole("button", { name: "More" }).click()
  await page.getByRole("menuitem", { name: "Details" }).click()
  await expect(dialog.getByText("alpha-api-prod", { exact: true })).toBeVisible()
})

test("deployment filters distinguish hidden environments and preserve read-only access on mobile", async ({
  page,
}) => {
  const { responses } = await mockPortal(page)
  responses["/auth/session"] = { ...session, user: { ...session.user, roles: { alpha: "viewer" } } }
  responses["/deployments"] = [
    deployment,
    { ...deployment, environment: "prod", application: "api-prod", operation: "Failed" },
    { ...deployment, service: "worker", application: "worker-dev", ready: 0 },
  ]
  await page.setViewportSize({ width: 320, height: 740 })
  await page.goto("/deployments")
  await page.getByRole("button", { name: /Needs attention/ }).click()
  await expect(page.getByText("Filtered out")).toHaveCount(1)
  await expect(page.getByText("Not deployed")).toHaveCount(1)
  await expect(page.getByText("Last sync failed")).toBeVisible()
  await expect(page.getByText("2 services · 2 deployments")).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
  await page.getByRole("button", { name: "api", exact: true }).click()
  const dialog = page.getByRole("region", { name: "Deployment details" })
  await expect(dialog.getByRole("tab", { name: "Overview" })).toBeVisible()
  await expect(dialog.getByRole("tab", { name: /Settings|Deploy|Logs/ })).toHaveCount(0)
  await dialog.getByRole("button", { name: "View events" }).click()
  await expect(dialog.getByText("No recent events available.")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page).toHaveURL(/status=attention$/)
  await page.getByRole("button", { name: "Clear filters" }).click()
  await expect(page.getByText("2 services · 3 deployments")).toBeVisible()
  await page.getByRole("link", { name: "Deployment activity" }).click()
  await expect(page).toHaveURL(/activity.*resource=deployment/)
  await expect(page.getByText("No matching operations.")).toBeVisible()
})

test("portal search opens an authorized service and hides admin destinations", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/service-operations/history"] = {
    items: [
      {
        id: "request",
        action: "configure",
        started_at: "2026-01-01T10:00:00Z",
        updated_at: "2026-01-01T10:00:45Z",
        status: "Succeeded",
        target: { before_memory: 1024, memory: 2048 },
      },
    ],
  }
  responses["/deployments"] = [
    {
      ...deployment,
      history: [
        { revision: "rev-two", deployed: "2026-01-02T10:00:00Z" },
        { revision: "rev-one", deployed: "2026-01-01T10:00:00Z" },
      ],
    },
  ]
  await page.goto("/projects")
  await expect(page.getByRole("button", { name: "Search portal" })).toBeVisible()
  await page.keyboard.press("Control+k")
  const dialog = page.getByRole("dialog")
  await expect(dialog.getByText("Infrastructure")).toHaveCount(0)
  await dialog.getByRole("textbox").fill("api")
  await expect(dialog.getByRole("link", { name: /api.*alpha/ })).toBeVisible()
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(/deployments\?release=alpha-api-dev/)
  const detail = page.getByRole("region", { name: "Deployment details" })
  await detail.getByRole("tab", { name: "Releases" }).click()
  await expect(detail.getByText("Latest · Revision changed")).toBeVisible()
  await expect(detail.getByText("Memory · 1 GiB → 2 GiB")).toBeVisible()
  await expect(detail.getByRole("listitem").getByText("rev-one")).toBeVisible()
  await detail.getByText("Compare revisions").click()
  await expect(detail.locator("details code")).toHaveText(["rev-one","rev-two"])
})

test("filtered DEV still checks production before recommending promotion", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/auth/session"] = { ...session, user: { ...session.user, roles: { alpha: "owner" } } }
  const dev = { ...deployment, managed: true, production_configured: true }
  const prod = { ...dev, application: "alpha-api-prod", environment: "prod" }
  responses["/deployments"] = [dev, prod]
  await page.goto("/deployments?env=dev")
  await expect(page.getByText("Same image")).toBeVisible()
  await expect(page.getByRole("button", { name: "Promote" })).toHaveCount(0)
  prod.health = "Degraded"
  await refresh(page).click()
  await page.getByRole("button", { name: /Inspect/ }).click()
  await expect(page).toHaveURL(/release=alpha-api-prod/)
  await expect(page.getByRole("region", { name: "Deployment details" })).toContainText("Production")
  await page.keyboard.press("Escape")
  await expect(page).toHaveURL(/env=dev$/)
  await expect(page.getByRole("button", { name: "Promote" })).toHaveCount(0)
})

test("registration can cancel or confirm discarding an unsaved draft", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/auth/session"] = { ...session, user: { ...session.user, roles: { alpha: "owner" } } }
  responses["/projects/alpha"] = alpha
  responses["/projects/alpha/production"] = { configured: false }
  responses["/projects/alpha/services/dev/repositories"] = { available: true, scope: "example.org/", items: [] }
  await page.goto("/projects/alpha/deployments?create=service")
  const name = page.getByPlaceholder("demo-api")
  await name.fill("draft-service")
  await page.keyboard.press("Escape")
  const confirm = page.getByRole("alertdialog")
  await confirm.getByRole("button", { name: "Cancel" }).click()
  await expect(confirm).toHaveCount(0)
  await expect(name).toHaveValue("draft-service")
  await page.keyboard.press("Escape")
  await confirm.getByRole("button", { name: "Discard changes" }).click()
  await expect(name).toHaveCount(0)
  await expect(page).toHaveURL(/alpha\/deployments$/)
})

test("production scheduling failures point to the affected environment", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/deployments"] = [
    {
      ...deployment,
      application: "prod-app",
      health: "Degraded",
      environment: "prod",
      ready: 0,
      rollout: {
        updated: 1,
        available: 0,
        events: [],
        issues: [],
        replicas: [],
        pods: [{ name: "waiting", phase: "Pending", is_ready: false, reason: "Unschedulable", restarts: 0 }],
      },
    },
  ]
  await page.goto("/deployments?release=prod-app")
  const panel = page.getByRole("region", { name: "Deployment diagnosis" })
  await expect(panel.getByRole("link", { name: "Project resources" })).toHaveAttribute(
    "href",
    "/projects/alpha/resources?env=prod",
  )
  await expect(panel.getByText("View logs")).toHaveCount(0)
})

test("running GitOps sync stays in the progressing filter", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/deployments"] = [{ ...deployment, operation: "Running" }]
  await page.goto("/deployments?status=Progressing")
  await expect(page.getByText("Syncing", { exact: true })).toBeVisible()
  await expect(page.getByText("1/1 ready", { exact: true })).toHaveCount(0)
})

test("history correlates a commit and opens rollback review without submitting", async ({ page }) => {
  const { responses } = await mockPortal(page)
  const previous = "sha256:" + "a".repeat(64),
    current = "sha256:" + "b".repeat(64)
  const when = "2026-02-01T01:00:00Z"
  responses["/deployments"] = [{ ...deployment, managed: true, history: [{ revision: "rev-1", deployed: when }] }]
  responses["/service-operations/history"] = {
    items: [
      {
        id: "op",
        revision: "rev-1",
        started_at: when,
        updated_at: when,
        action: "deploy",
        status: "Succeeded",
        target: { previous, digest: current },
      },
    ],
  }
  responses["/projects/alpha/releases/dev/api"] = {
    configured: true,
    current,
    repository: "test/api",
    history: [
      {
        revision: "rev-1",
        requested_at: when,
        previous_image: "test/api@" + previous,
        target_image: "test/api@" + current,
      },
    ],
  }
  await page.goto("/deployments?release=alpha-api-dev")
  await page.getByRole("tab", { name: "Releases" }).click()
  const entry = page.getByRole("listitem").filter({ hasText: "rev-1" })
  await expect(entry).toContainText("aaaaaaaaaaaa → bbbbbbbbbbbb")
  await entry.getByRole("button", { name: /Review rollback/ }).click()
  await expect(page.getByRole("heading", { name: /Roll back/ })).toBeVisible()
  await page.getByRole("button", { name: "Cancel" }).click()
  await expect(entry).toBeVisible()
})

test("service pins open the selected environment from overview", async ({ page }) => {
  await mockPortal(page)
  await page.goto("/deployments")
  await page.getByRole("button", { name: "Pin api", exact: true }).click()
  await page.goto("/")
  await page.getByRole("link", { name: "alpha / api · DEV" }).click()
  await expect(page).toHaveURL(/release=alpha-api-dev/)
})

test("Git repository registration reviews the published development digest", async ({page}) => {
  const { responses } = await mockPortal(page)
  responses["/auth/session"] = { ...session, user: { ...session.user, roles: { alpha: "owner" } } }
  responses["/projects/alpha"] = alpha
  const base = "/projects/alpha/services/dev"
  const repo = "ghcr.io/team/demo"
  const digest = "sha256:" + "a".repeat(64)
  responses[base + "/repositories"] = {scope:repo, items:[repo],available:true,next:null}
  responses[base + "/development-image"] = {tag:"dev",digest}
  await page.goto("/projects/alpha/deployments?create=service")
  await page.getByRole("button",{name:"Git Repository"}).click()
  await page.getByLabel("Service name").fill("demo")
  await page.getByLabel("GitHub or GitLab repository").fill("https://github.com/team/demo")
  await expect(page.getByRole("link",{name:"View build logs"})).toHaveAttribute("href","https://github.com/team/demo/actions")
  await page.getByRole("button",{name:"Check published dev image"}).click()
  await page.getByRole("button",{name:"Review registration"}).click()
  await expect(page.getByText(repo + " · dev")).toBeVisible()
  await expect(page.getByText(digest,{exact:true})).toBeVisible()
  responses[base]={application:"alpha-demo-dev",operation_id:"registered",revision:"abc12345"}
  await page.getByRole("button",{name:"Register and deploy"}).click()
  await expect(page.getByRole("link",{name:"Track registration"})).toHaveAttribute("href",/operation=registered/)
  await page.getByRole("button",{name:"View deployments"}).click()
  await expect(page).toHaveURL(/env=dev.*q=demo/)
})

test("promotion confirms the release version against the reviewed digest", async ({ page }) => {
  const { responses } = await mockPortal(page)
  responses["/auth/session"] = { ...session, user: { ...session.user, roles: { alpha: "owner" } } }
  responses["/deployments"] = [{ ...deployment, managed: true, production_configured: true }]
  const path = "/projects/alpha/promotions/api"
  const digest = "sha256:" + "b".repeat(64)
  responses[path] = {
    application: "alpha-api-prod", production_uid: "prod", uid: "dev", head: "a".repeat(40),
    port: 8000, repository: "ghcr.io/team/demo", current: "sha256:" + "a".repeat(64), digest,
    previous_version: "v1.0.0", versions: { patch: "v1.0.1", minor: "v1.1.0", major: "v2.0.0" },
    resources: { exposure: "internal", cpu: 100, memory: 128, replicas: 2, readiness_path: "/" },
  }
  await page.goto("/deployments")
  await page.getByRole("button", { name: "Promote", exact: true }).click()
  const confirm = page.getByLabel(/Deploy this image/)
  await confirm.check()
  await page.getByLabel(/Release version/).selectOption("minor")
  await expect(confirm).not.toBeChecked()
  await page.getByLabel("Model name", { exact: false }).fill("forecast")
  await page.getByLabel("Model version").fill("42")
  await page.getByLabel("Release notes").fill("Reviewed")
  await confirm.check()
  const request = page.waitForRequest(r => r.method() === "POST" && r.url().endsWith(path))
  await page.getByRole("button", { name: "Promote to production" }).click()
  expect((await request).postDataJSON()).toMatchObject({
    version: "v1.1.0", model_name: "forecast", model_version: "42", release_notes: "Reviewed", digest,
  })
})

test("readiness guidance opens logs for the unready pod while the previous pod still serves", async ({page}) => {
  const {responses} = await mockPortal(page)
  responses["/deployments"] = [{
    ...deployment, state:"Progressing", stage:"replacing", managed:true,
    rollout:{updated:1,available:1,issues:[],replicas:[],
      pods:["old","new"].map(name=>({name,is_ready:name==="old",reason:null,phase:"Running",restarts:0})),
      events:[{type:"Warning",reason:"Unhealthy",object:"Pod/new",hint:"Readiness check failed"}]},
  }]
  await page.goto("/deployments?release=alpha-api-dev")
  const panel=page.getByRole("region",{name:"Deployment diagnosis"})
  await expect(panel.getByText(/0.0.0.0/)).toBeVisible()
  await panel.getByRole("button",{name:"View logs"}).click()
  await expect(page.getByLabel("Service pod")).toContainText("new")
})
