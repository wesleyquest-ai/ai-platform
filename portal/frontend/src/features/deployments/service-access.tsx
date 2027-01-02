import { modeName } from "./service-exposure"
import { CopyButton } from "@/components/operations/copy-button"
import { type DeploymentDetailData as Detail } from "./api"

export function ServiceAccess({ row }: { row: Detail }) {
  const endpoint = row.access
  const command = "curl " + endpoint?.url
  return (
    <>
      {row.managed && (
        <div className="space-y-2 border-b pb-4">
          <h3 className="font-semibold">Service access · {modeName(row.exposure)}</h3>
          {row.external_url ? (
            <div className="flex flex-wrap items-center gap-2">
              <a
                className="min-w-0 flex-1 break-all underline"
                href={row.external_url}
                target="_blank"
                rel="noopener noreferrer"
              >
                {row.external_url} ↗
              </a>
              <a
                href={new URL("/docs", row.external_url).href}
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary underline"
              >
                FastAPI docs (if enabled) ↗
              </a>
              <CopyButton text={row.external_url} label="Copy external URL" />
            </div>
          ) : (
            <p className="text-muted-foreground">No external endpoint configured.</p>
          )}
        </div>
      )}
      {!endpoint ? (
        <p className="text-muted-foreground">No internal HTTP endpoint. Check the service port.</p>
      ) : (
        <>
          <h3 className="font-semibold">Internal endpoint</h3>
          <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/40 p-3">
            <code className="min-w-0 flex-1 select-all break-all">{endpoint.url}</code>
            <CopyButton text={endpoint.url} label="Copy URL" />
          </div>
          <p className="text-muted-foreground">ClusterIP · HTTP · Port {endpoint.port}</p>
          <div className="space-y-3 border-t pt-4">
            <h3 className="font-semibold">Workspace access</h3>
            {row.environment === "prod" ? (
              <p>Production is isolated from development workspaces.</p>
            ) : !endpoint.workspace ? (
              <p>
                Workspace access is unavailable for this service. Check its pod label and network policies.
              </p>
            ) : (
              <>
                <p>
                  Run in a workspace in <strong>{row.namespace}</strong>.
                </p>
                {!row.ready && <p role="status">Waiting for a ready pod.</p>}
                <div className="flex flex-wrap items-center gap-2 rounded-md border p-3">
                  <code className="min-w-0 flex-1 select-all break-all">{command}</code>
                  <CopyButton text={command} label="Copy command" />
                </div>
              </>
            )}
          </div>
        </>
      )}
    </>
  )
}
