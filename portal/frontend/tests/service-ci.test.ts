import { test } from "node:test"
import assert from "node:assert/strict"
import { buildConfig } from "@/features/deployments/service-ci"

test("CI uses protected branch pushes, relative Dockerfiles and native registries", () => {
  const github = buildConfig("https://github.com/Team/Demo.git", "api", "ci/Dockerfile", "main", "")
  assert.equal(github?.image, "ghcr.io/team/demo")
  assert.ok(github?.yaml.includes("docker build -f 'api/ci/Dockerfile'"))
  assert.ok(github?.yaml.includes("${{ github.sha }}"))
  const gitlab = buildConfig(
    "https://git.example.org/group/app",
    ".",
    "Dockerfile",
    "release/dev",
    "registry.example.org/group/app",
  )
  assert.ok(gitlab?.yaml.includes('CI_COMMIT_BRANCH == "release/dev"'))
  assert.ok(gitlab?.yaml.includes("test \"$IMAGE\" = 'registry.example.org/group/app'"))
  for (const input of ["../escape", "$(bad)", "test\nnext", "'", "${{ github.token }}"]) {
    assert.equal(buildConfig("https://github.com/team/app", input, "Dockerfile", "main", ""), undefined)
    assert.equal(buildConfig("https://github.com/team/app", ".", "Dockerfile", input, ""), undefined)
  }
})
