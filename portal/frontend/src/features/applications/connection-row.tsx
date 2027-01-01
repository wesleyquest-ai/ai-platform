import { EnvironmentBadge } from "@/components/common/environment-badge"
import { Link } from "react-router"
import { useQuery } from "@tanstack/react-query"
import { RelativeTime } from "@/components/common/refresh"
import { Button } from "@/components/ui/button"
import { apiQuery } from "@/lib/api"
import type { Connection } from "./api"

export function Check({ project, env = "dev" }: { project: string; env?: string }) {
  const query = useQuery({
    ...apiQuery<{ dag: string; paused: boolean }>(
      "/projects/" + encodeURIComponent(project) + "/integrations/airflow/check?env=" + env,
    ),
    enabled: false,
    retry: false,
  })
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs @3xl/main:justify-end">
      {query.isError ? (
        <span role="alert" className="text-destructive">
          {query.error.message} · Check the environment and project access
        </span>
      ) : (
        query.data && (
          <span role="status" className="break-all">
            {query.data.dag} · {query.data.paused ? "Paused or unavailable" : "Reachable"} ·{" "}
            <RelativeTime time={query.dataUpdatedAt} />
          </span>
        )
      )}
      <Button
        variant="outline"
        size="sm"
        aria-description={project + " · " + env.toUpperCase()}
        disabled={query.isFetching}
        onClick={() => void query.refetch()}
      >
        {query.isFetching ? "Checking…" : "Check connection"}
      </Button>
    </div>
  )
}

export function Binding({
  item,
  canCheck,
  global,
}: {
  item: Connection
  canCheck: boolean
  global: boolean
}) {
  return (
    <div className="grid min-w-0 items-center gap-2 border-t px-4 py-3 text-sm @3xl/main:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_10rem]">
      <div className="flex flex-wrap items-center gap-2 @3xl/main:contents">
        <Link
          to={
            "/projects/" +
            encodeURIComponent(item.project) +
            (global
              ? "/settings?section=connections#airflow"
              : "/pipelines?env=" + (item.environment ?? "dev"))
          }
          className="break-all font-medium text-primary hover:underline"
        >
          {item.project}
        </Link>
        <span className="text-xs text-muted-foreground">
          <EnvironmentBadge environment={item.environment ?? "dev"} /> · {item.status}
          {item.count > 0 && " · " + item.count + (item.count === 1 ? " pipeline" : " pipelines")}
        </span>
      </div>
      {item.probe ? (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span
            className={
              item.probe === "Reachable"
                ? "text-success"
                : item.probe === "Checking"
                  ? "text-muted-foreground"
                  : "text-warning"
            }
          >
            {item.probe}
          </span>
          {item.checked && <RelativeTime prefix="Checked " time={Date.parse(item.checked)} />}
          {item.last_success && item.last_success !== item.checked && (
            <RelativeTime prefix="Last reachable " time={Date.parse(item.last_success)} />
          )}
        </div>
      ) : (
        <span className="text-xs text-muted-foreground">Not checked</span>
      )}
      {canCheck && item.count > 0 && <Check project={item.project} env={item.environment} />}
    </div>
  )
}
