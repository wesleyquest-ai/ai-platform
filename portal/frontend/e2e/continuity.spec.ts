import { expect, test } from "@playwright/test"
import { mockPortal, deployment, alpha } from "./portal-fixture"

test("continue working checks current access and retains the production environment", async ({ page }) => {
  const { responses: r } = await mockPortal(page)
  r["/projects/alpha"] = alpha
  r["/pipelines"] = { items: [{ project: "alpha", dag: "train", environment: "prod" }], unavailable: [] }
  r["/projects/alpha/pipelines-prod"] = { dags: ["train"], can_run: false }
  r["/projects/alpha/pipelines-prod/train/runs"] = { runs: [], paused: false, more: false }
  await page.goto("/projects/alpha/pipelines?env=prod&dag=train")
  await expect(page.getByRole("region", { name: "Pipeline details" })).toBeVisible()
  await page.goto("/deployments?release=alpha-api-dev")
  await expect(page.getByRole("region", { name: "Deployment details" })).toBeVisible()
  await page.goto("/")
  const resume = page.getByRole("region", { name: "Continue working" })
  await expect(resume.getByRole("link", { name: /train/ })).toHaveAttribute(
    "href",
    "/projects/alpha/pipelines?dag=train&env=prod",
  )
  await expect(resume.getByRole("link", { name: /api/ })).toHaveAttribute(
    "href",
    /env=dev&release=alpha-api-dev/,
  )
  r["/pipelines"] = { items: [], unavailable: [] }
  r["/deployments"] = []
  await page.reload()
  await expect(page.getByRole("heading", { name: "My projects" })).toBeVisible()
  await expect(resume).toHaveCount(0)
})

test("failed observation stays separate from a failed run and production issues come first", async ({
  page,
}) => {
  const { responses: r } = await mockPortal(page)
  const checked = new Date().toISOString()
  r["/pipelines"] = {
    items: [
      {
        project: "alpha",
        environment: "dev",
        dag: "old",
        health: { checked, stale: false, snapshot: null, previous: { at: checked, state: "failed" } },
      },
    ],
    unavailable: [],
  }
  r["/deployments"] = [{ ...deployment, environment: "prod", operation: "Failed" }]
  await page.goto("/")
  const alerts = page.getByRole("region", { name: "Needs attention" })
  await expect(alerts.getByRole("link").first()).toContainText("PROD")
  await expect(alerts.getByText(/Latest run failed/)).toHaveCount(0)
  await alerts.getByText("Check pipeline connections").click()
  await expect(page.getByText(/Last observed · failed/)).toBeVisible()
  await expect(page.getByRole("button", { name: /Failed\s*0/ })).toBeVisible()
  await expect(page.getByRole("button", { name: /Unavailable\s*1/ })).toBeVisible()
})

test("pipeline activity shows only recorded stages and GitOps revision", async ({ page }) => {
  const { responses: r } = await mockPortal(page)
  const now = new Date().toISOString()
  r["/activity"] = {
    items: [
      {
        id: "a",
        project: "alpha",
        kind: "pipeline",
        service: "train",
        action: "promote",
        environment: "prod",
        username: "Member",
        status: "Succeeded",
        phase: "verified",
        started_at: now,
        updated_at: now,
        milestones: [
          { phase: "syncing", revision: "1234567890abc", occurred_at: now },
          { phase: "verified", occurred_at: now },
        ],
      },
    ],
  }
  await page.goto("/activity")
  const timeline = page.getByRole("region", { name: "Progress" })
  await expect(timeline.getByText("1234567890")).toBeVisible()
  await expect(timeline.getByText("Production DAG verified")).toBeVisible()
  await expect(timeline.getByText(/Revision synced/)).toHaveCount(0)
  await expect(timeline.locator("time")).toHaveCount(3)
})

test("mobile deployment comparisons sort by actual deployment time", async ({ page }) => {
  const { responses: r } = await mockPortal(page)
  r["/deployments"] = [
    deployment,
    { ...deployment, environment: "prod", application: "alpha-api-prod" },
    {
      ...deployment,
      application: "worker",
      service: "worker",
      history: [{ deployed: new Date().toISOString() }],
    },
  ]
  await page.goto("/deployments")
  await expect(page.getByText("Up to date")).toBeVisible()
  await expect(page.getByRole("columnheader",{name:"Action"})).toHaveCount(0)
  await page.setViewportSize({ width: 360, height: 780 })
  await page.getByRole("button", { name: "Filters", exact: true }).click()
  await page.getByRole("combobox", { name: "Sort deployments" }).click()
  await page.getByRole("option", { name: "Most recent" }).click()
  await expect(page.locator("tbody tr").first()).toContainText("worker")
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test("Overview distinguishes directory errors from reported pipeline failures", async ({ page }) => {
  const { status } = await mockPortal(page)
  status["/pipelines"] = 503
  await page.goto("/")
  await expect(page.getByRole("link", { name: "Pipeline status unavailable" })).toBeVisible()
  await expect(page.getByText(/Latest run failed/)).toHaveCount(0)
})
