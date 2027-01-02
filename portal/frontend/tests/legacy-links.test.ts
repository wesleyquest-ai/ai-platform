import { test } from "node:test"
import assert from "node:assert/strict"
import { operationLink, projectLink } from "@/lib/legacy-links"

test("old links preserve role, environment and encoded operation IDs", () => {
  const params = new URLSearchParams("view=list")
  assert.equal(projectLink("/p", "development", "", params, true)?.pathname, "/p/workspaces")
  assert.equal(projectLink("/p", "development", "", params, false)?.pathname, "/p/resources")
  assert.equal(projectLink("/p", "production", "storage", params, true)?.search, "view=list&env=prod&section=storage")
  assert.equal(params.toString(), "view=list")
  assert.equal(projectLink("/p", "resources", "", params, true), undefined)
  assert.equal(operationLink("/projects", "?operation=a%26b"), "/activity?operation=a%26b")
  assert.equal(operationLink("/activity", "?operation=a"), undefined)
})
