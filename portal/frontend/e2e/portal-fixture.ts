import type { Page } from "@playwright/test"
export const session = {
  status: "authenticated",
  user: { id: "user", name: "Member", admin: false, projects: ["alpha"], roles: { alpha: "developer" } },
}
export const project = { id: "alpha", name: "Alpha project", namespace: "alpha", status: "Healthy", pod_count: 1 }
export const deployment = {
  project: "alpha",
  service: "api",
  application: "alpha-api-dev",
  environment: "dev",
  namespace: "alpha",
  health: "Healthy",
  sync: "Synced",
  ready: 1,
  desired: 1,
  images: ["api:v1"],
  history: [],
  conditions: [],
}

export async function mockPortal(page: Page) {
  const responses: Record<string, unknown> = {
    "/auth/session": session,
    "/projects": { demo: false, items: [project] },
    "/me/projects": {},
    "/overview/usage": { status: "disabled" },
    "/deployments": [deployment],
    "/pipelines": { items: [], unavailable: [] },
    "/activity": { items: [] },
    "/activity/running": { running: 0 },
    "/workspaces/mine": { enabled: true, projects: {} },
  }
  const status: Record<string, number> = {}
  const calls: Record<string, number> = {}
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname.slice("/api/v1".length)
    calls[path] = (calls[path] ?? 0) + 1
    const code = status[path] ?? (path in responses ? 200 : 404)
    await route.fulfill({ status: code, json: code === 200 ? responses[path] : { detail: "Request failed" } })
  })
  return { responses, status, calls }
}

export const inventory = { images: ["python"], items: [] }
export const alpha = {
  ...project,
  demo: false,
  native_workspaces: true,
  pods: [],
  quotas: [
    {
      name: "project-capacity",
      entries: [
        { resource: "requests.cpu", hard: "2", used: "500m" },
        { resource: "requests.memory", hard: "8Gi", used: "1Gi" },
        { resource: "requests.storage", hard: "100Gi", used: "20Gi" },
      ],
    },
  ],
}
