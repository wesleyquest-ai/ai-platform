import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { apiQuery } from "@/lib/api"
import { buildConfig } from "./service-ci"
import type { ImageChoice } from "./image-picker"
export function useServiceBuild(
  project: string,
  repository: string,
  initialSource = "",
  fromWorkspace = false,
) {
  const [source, setSource] = useState(initialSource)
  const [git, setGit] = useState(fromWorkspace)
  const [branch, setBranch] = useState("main")
  const [context, setContext] = useState(".")
  const [file, setFile] = useState("Dockerfile")
  const config = git && buildConfig(source, context, file, branch, repository)
  const built = useQuery({
    ...apiQuery<ImageChoice>(
      "/projects/" + project + "/services/dev/development-image?repository=" + encodeURIComponent(repository),
      ["service-build", project, repository, source, branch, context, file],
    ),
    enabled: false,
    retry: false,
    gcTime: 0,
  })
  return {
    source,
    setSource,
    git,
    setGit,
    branch,
    setBranch,
    context,
    setContext,
    file,
    setFile,
    config,
    built,
    repository,
  }
}
type Build = ReturnType<typeof useServiceBuild>
export function BuildFields({ build }: { build: Build }) {
  const { source, setSource, branch, setBranch, context, setContext, file, setFile, config } = build
  return (
    <div className="grid gap-3 rounded-lg border p-3">
      <label>
        GitHub or GitLab repository
        <Input
          required
          type="url"
          value={source}
          placeholder="https://github.com/team/app"
          onChange={(e) => setSource(e.target.value.trim())}
        />
      </label>
      <div className="grid gap-2 sm:grid-cols-3">
        <label>
          Branch
          <Input required value={branch} onChange={(e) => setBranch(e.target.value)} />
        </label>
        <label>
          Build context
          <Input required value={context} onChange={(e) => setContext(e.target.value)} />
        </label>
        <label>
          Dockerfile in context
          <Input required value={file} onChange={(e) => setFile(e.target.value)} />
        </label>
      </div>
      <p>
        Use a protected branch. CI builds and runs tests/check.sh when present. The first deployment requires
        a published dev tag.
      </p>
      {config && (
        <p>
          Image repository · <code>{config.image}</code>
        </p>
      )}
    </div>
  )
}
export function BuildStatus({ build, digest, bundled }: { build: Build; digest: string; bundled?: boolean }) {
  const { config, repository, branch, built } = build
  return !config || config.image !== repository ? (
    <p role="status">
      Check the source, relative paths and project registry. Use GHCR for GitHub or the GitLab project
      registry.
    </p>
  ) : (
    <div className="grid gap-2 rounded-lg border p-3">
      {bundled &&
      branch === "main" &&
      config.logs.endsWith("/actions") &&
      build.context === "." &&
      build.file === "Dockerfile" ? (
        <p>
          The FastAPI starter includes Service CI. Push main and wait for the workflow to publish the dev
          image.
        </p>
      ) : (
        <p>
          Commit{" "}
          <a
            className="underline"
            download={config.filename}
            href={"data:text/plain;charset=utf-8," + encodeURIComponent(config.yaml)}
          >
            {config.location}
          </a>{" "}
          to {branch}.
          {config.logs.endsWith("/pipelines") &&
            " Include it from .gitlab-ci.yml on a trusted Docker runner."}
        </p>
      )}
      <a className="underline" target="_blank" rel="noreferrer" href={config.logs}>
        View build logs
      </a>
      <Button
        type="button"
        variant="outline"
        disabled={built.isFetching}
        onClick={() => void built.refetch()}
      >
        Check published dev image
      </Button>
      {built.error && <p role="alert">{built.error.message}</p>}
      {digest && <code className="break-all">{digest}</code>}
    </div>
  )
}
