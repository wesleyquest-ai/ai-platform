import { execFileSync, spawnSync } from "node:child_process"
import assert from "node:assert/strict"
import { test } from "node:test"
import { parse } from "yaml"
import { buildConfig } from "@/features/deployments/service-ci"

const github = buildConfig("https://github.com/Team/Demo.git", "api", "ci/Dockerfile", "main", "")!
const gitlab = buildConfig(
  "https://git.example.org/group/app",
  ".",
  "Dockerfile",
  "release/dev",
  "registry.example.org/group/app",
)!

test("GitHub uses the selected branch, relative Dockerfile and GHCR", () => {
  const workflow = parse(github.yaml)
  assert.deepEqual(workflow.on.push.branches, ["main"])
  const job = workflow.jobs.publish
  assert.equal(job.env.IMAGE, "ghcr.io/team/demo")
  assert.equal(job.env.SHA, "${{ github.sha }}")
  const build = job.steps.find((step: { name: string }) => step.name === "Build and check").run
  assert.ok(build.includes("docker build -f 'api/ci/Dockerfile'"))
  execFileSync("bash", ["-n"], { input: build })
})

test("GitLab restricts publication to pushes on the selected branch and project registry", () => {
  const job = parse(gitlab.yaml)["service-image"]
  assert.equal(job.rules[0].if, '$CI_PIPELINE_SOURCE == "push" && $CI_COMMIT_BRANCH == "release/dev"')
  assert.ok(job.script[0].includes("test \"$IMAGE\" = 'registry.example.org/group/app'"))
})

for (const config of [github, gitlab]) {
  test(`${config.image} always publishes the SHA and only updates dev at branch head`, () => {
    const workflow = parse(config.yaml)
    const script = workflow.jobs?.publish.steps.at(-1).run ?? workflow["service-image"].script[0]
    for (const head of ["current", "newer", ""]) {
      const result = spawnSync("bash", ["-eu", "-o", "pipefail", "-c", `
        docker() { if [[ $1 == push ]]; then echo "$2"; elif [[ $1 == login ]]; then cat >/dev/null; fi; }
        gh() { echo "$HEAD_SHA"; }
        git() { printf '%s\\trefs/heads/release/dev\\n' "$HEAD_SHA"; }
        ${script}
      `], {
        encoding: "utf8",
        env: {
          HEAD_SHA: head, IMAGE: config.image, SHA: "current",
          GITHUB_REPOSITORY: "Team/Demo", GITHUB_REF_NAME: "main",
          CI_REGISTRY_IMAGE: config.image, CI_COMMIT_SHA: "current", CI_COMMIT_BRANCH: "release/dev",
          CI_PROJECT_URL: "https://git.example.org/group/app", CI_REGISTRY: "registry.example.org",
          CI_REGISTRY_USER: "runner", CI_REGISTRY_PASSWORD: "",
        },
      })
      const expected = [config.image + ":current"]
      if (head === "current") expected.push(config.image + ":dev")
      assert.equal(result.status, head ? 0 : 1, result.stderr)
      assert.deepEqual(result.stdout.trim().split("\n"), expected)
    }
  })
}

test("reject unsafe build paths and branch names", () => {
  for (const input of ["../escape", "$(bad)", "test\nnext", "'", "${{ github.token }}"]) {
    assert.equal(buildConfig("https://github.com/team/app", input, "Dockerfile", "main", ""), undefined)
    assert.equal(buildConfig("https://github.com/team/app", ".", input, "main", ""), undefined)
    assert.equal(buildConfig("https://github.com/team/app", ".", "Dockerfile", input, ""), undefined)
  }
})
