const segment = /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/

export function buildConfig(
  source: string,
  context: string,
  file: string,
  branch: string,
  repository: string,
) {
  const parts = source.match(/^https:\/\/([a-zA-Z0-9.-]+(?::[0-9]+)?)\/(.+)$/)
  if (!parts || !parts[2].split("/").every((s) => segment.test(s)) || !parts[2].includes("/")) return
  const github = parts[1].toLowerCase() === "github.com"
  const path = parts[2].replace(/\.git$/, "")
  if (github && path.split("/").length !== 2) return
  if (
    !branch
      .split("/")
      .every((s) => segment.test(s) && !s.endsWith(".") && !s.endsWith(".lock") && !s.includes(".."))
  )
    return
  if (context !== "." && !context.split("/").every((s) => segment.test(s))) return
  if (!file.split("/").every((s) => segment.test(s))) return
  const root = "https://" + parts[1] + "/" + path
  const image = github ? "ghcr.io/" + path.toLowerCase() : repository
  if (!/^[a-z0-9][a-z0-9.-]*(:[0-9]+)?(\/[a-z0-9][a-z0-9._-]*)+$/.test(image)) return
  const build = `docker build -f '${context}/${file}' -t "$IMAGE:$SHA" --label "org.opencontainers.image.revision=$SHA" --label "org.opencontainers.image.source=$SOURCE" '${context}'
if [ -f '${context}/tests/check.sh' ]; then (cd '${context}' && bash tests/check.sh "$IMAGE:$SHA"); fi`
  const publish = (lookup: string) => `docker push "$IMAGE:$SHA"
${lookup}
if [ -z "$head" ]; then
  echo "Could not resolve the branch head" >&2
  exit 1
fi
if [ "$head" = "$SHA" ]; then
  docker tag "$IMAGE:$SHA" "$IMAGE:dev"
  docker push "$IMAGE:dev"
else
  echo "Branch moved. Skipping dev tag." >&2
fi`
  const indent = (s: string, n: number) =>
    s
      .split("\n")
      .map((line) => " ".repeat(n) + line)
      .join("\n")
  if (github)
    return {
      image,
      logs: root + "/actions",
      filename: "service-image.yaml",
      location: ".github/workflows/service-image.yaml",
      yaml: `name: Service image
on:
  push:
    branches: ['${branch}']
permissions:
  contents: read
  packages: write
concurrency: service-image-development
jobs:
  publish:
    runs-on: ubuntu-latest
    timeout-minutes: 30
    env:
      IMAGE: '${image}'
      SOURCE: '${root}'
      SHA: \${{ github.sha }}
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1
        with:
          persist-credentials: false
      - name: Build and check
        run: |
${indent(build, 10)}
      - uses: docker/login-action@8aa5831fb8d48d8f76594c7ddde61ae58019f550
        with:
          registry: ghcr.io
          username: \${{ github.actor }}
          password: \${{ secrets.GITHUB_TOKEN }}
      - name: Publish
        env:
          GH_TOKEN: \${{ github.token }}
        run: |
${indent(publish('head=$(gh api -X GET "repos/$GITHUB_REPOSITORY/commits" -f sha="$GITHUB_REF_NAME" -F per_page=1 --jq ".[0].sha // empty")'), 10)}
`,
    }
  return {
    image,
    logs: root + "/-/pipelines",
    filename: "service-image.yaml",
    location: "service-image.yaml",
    yaml: `# Include this file from .gitlab-ci.yml on a trusted runner with Docker and Git.
service-image:
  resource_group: service-image-development
  rules:
    - if: '$CI_PIPELINE_SOURCE == "push" && $CI_COMMIT_BRANCH == "${branch}"'
  script:
    - |
      set -eu
      IMAGE="$CI_REGISTRY_IMAGE"
      test "$IMAGE" = '${image}'
      SHA="$CI_COMMIT_SHA"
      SOURCE="$CI_PROJECT_URL"
${indent(build, 6)}
      echo "$CI_REGISTRY_PASSWORD" | docker login "$CI_REGISTRY" -u "$CI_REGISTRY_USER" --password-stdin
${indent(publish('ref=$(git ls-remote --exit-code origin "refs/heads/$CI_COMMIT_BRANCH")\nhead=${ref%%[[:space:]]*}'), 6)}
`,
  }
}
