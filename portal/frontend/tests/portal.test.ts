import { test } from "node:test"
import assert from "node:assert/strict"
import { combined, defaults } from "@/features/projects/management-api"
import { parseQuota, toInputs } from "@/features/projects/quota-input"
import { validateCapacity, validStorage } from "@/features/projects/project-validation"
import { validateId, buildChange } from "@/features/projects/project-change"
import { budget } from "@/features/infrastructure/pool"
import { historyInterval, runPolicy } from "@/features/pipelines/run-policy"
import { dashboardRefreshMs, runningRefreshMs } from "@/lib/dashboard-query"
import { usagePercent } from "@/lib/format-compute"
import { attention } from "@/features/deployments/api"

const project = { id: "project-a", name: "A", description: "test", development: defaults }
test("resource changes preserve metadata and reserved IDs stay blocked", () => {
  const options = { enabled: true, projects: { [project.id]: project }, deleted: ["project-old"] }
  for (const id of [project.id, "project-old", "project-", "project-Upper"])
    assert.ok(validateId(id, options))
  assert.equal(validateId("project-next", options), undefined)
  const development = { ...defaults, pods: 20 }
  const change = buildChange({ mode: "resources", id: project.id }, project.id, new FormData(), project, {
    development,
  })
  assert.deepEqual(change.project, { ...project, development })
  assert.equal(change.previous, project)
})

test("quota input converts cores and GiB without silently rounding", () => {
  const inputs = toInputs({ ...defaults, cpuRequestMillis: 125, memoryRequestMiB: 128 })
  assert.equal(inputs.cpuRequestMillis, "0.125")
  assert.equal(inputs.memoryRequestMiB, "0.125")
  assert.equal(parseQuota(inputs).valid, true)
  for (const invalid of [
    { cpuRequestMillis: "0.1251" },
    { memoryRequestMiB: "0.1" },
    { pods: "1.5" },
    { cpuLimitMillis: "0.1" },
  ])
    assert.equal(parseQuota({ ...inputs, ...invalid }).valid, false)
  assert.ok(validStorage("1"))
  for (const value of ["0", "1.5", "2147483648"]) assert.equal(validStorage(value), false)
})

const allocatable = { cpu_cores: 2, memory_bytes: 4 * 2 ** 30 }
const node = { name: "a", ready: true, cordoned: false, allocatable }
const snapshot = {
  status: "live" as const,
  evaluated_at: "",
  capacity: allocatable,
  allocatable,
  usage: allocatable,
  metrics_available: true,
  namespace_count: null,
  running_pods: null,
  pending_pods: null,
  usage_groups: [],
  nodes: [node, { ...node, name: "b" }, { ...node, name: "c", cordoned: true }],
}
const reserve = { cpuMillis: 500, memoryMiB: 1024 }
test("pool sums eligible nodes and subtracts reserve once and both environments", () => {
  const rows = budget(snapshot, reserve, [
    { ...project, production: { ...defaults, storageQuota: { requestsGi: 10, claims: 1 } } },
  ])
  assert.deepEqual(
    rows?.map((row) => row.available),
    [1500, 3072],
  )
  assert.equal(budget({ ...snapshot, nodes: [{ ...node, ready: null }] }, reserve, []), null)
})
test("combined request cap and already allocated resources constrain edits", () => {
  const rows = budget({ ...snapshot, nodes: [node] }, reserve, [])
  const input = {
    mode: "create" as const,
    rows,
    original: defaults,
    initial: defaults,
    development: defaults,
    total: combined(defaults, defaults),
    production: defaults,
    advanced: false,
    inputErrors: {},
    prodInputErrors: {},
  }
  assert.ok(validateCapacity(input).prodErrors.cpuRequestMillis)
  const smaller = { ...defaults, pods: 5 }
  const result = validateCapacity({
    ...input,
    mode: "resources",
    development: smaller,
    total: smaller,
    production: undefined,
    usedQuota: defaults,
  })
  assert.ok(result.errors.pods)
  assert.equal(result.reducing, true)
})
const idle = { paused: false, more: false, runs: [] }
const busy = { ...idle, runs: [{ state: "queued", id: "run", time: "", duration: null }] }
test("run and retry recheck paused, broken, active and historical states", () => {
  for (const data of [{ ...idle, paused: true }, { ...idle, broken: true }, busy]) {
    const policy = runPolicy(data, 1, false, false)
    assert.ok(policy.launchBlocked && policy.retryBlocked)
  }
  assert.ok(runPolicy(idle, 2, false, false).retryBlocked)
  assert.ok(runPolicy(idle, 1, true, false).retryBlocked)
  const uncertain = runPolicy(idle, 1, false, true)
  assert.ok(uncertain.launchBlocked && !uncertain.retryBlocked)
})
test("inactive history pages stop polling", () => {
  assert.equal(historyInterval(idle, 1), dashboardRefreshMs)
  assert.equal(historyInterval(idle, 2), false)
  assert.equal(historyInterval(busy, 2), runningRefreshMs)
})
test("deployment state takes precedence over legacy readiness fallback", () => {
  const row = {
    project: "a",
    service: "b",
    application: "a-b",
    environment: "dev",
    health: "Healthy",
    sync: "Synced",
    operation: null,
    ready: 0,
    desired: 1,
  }
  assert.ok(attention(row))
  assert.equal(attention({ ...row, state: "Progressing" }), false)
})
test("zero usage is distinct from unknown usage or a missing baseline", () => {
  assert.equal(usagePercent(0, 100), 0)
  assert.equal(usagePercent(null, 100), null)
  assert.equal(usagePercent(2, 0), null)
  assert.equal(usagePercent(3, 2), 150)
})
