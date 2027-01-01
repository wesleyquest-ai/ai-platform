import { formatDateTime } from "@/lib/datetime"
import { useUrlFilter } from "@/hooks/use-url-filter"
import { SearchField } from "@/components/common/filters"
import { QueryFeedback, EmptyState } from "@/components/common/feedback"
import { Refresh, RelativeTime } from "@/components/common/refresh"
import { RegistryImages } from "./registry-images"
import { ResourcePage, useResourceNavigation } from "@/components/common/resource-page"
import { Link } from "react-router"
import { PageHeading } from "@/components/common/page-heading"
import { Button } from "@/components/ui/button"
import { Card, CardDescription, CardTitle } from "@/components/ui/card"
import { useState } from "react"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { catalog, type Config } from "./registry-api"
import { RegistryForm } from "./registry-form"
const hint = "text-sm text-muted-foreground"
export function Registries() {
  const query = useDashboardQuery(catalog)
  const [search, setSearch] = useUrlFilter("q")
  const term = search.trim().toLowerCase()
  const [edit, setEdit] = useState<{ name: string; config: Config }>()
  const [message, setMessage] = useState("")
  const config = query.data
  const profiles = Object.entries(config?.profiles ?? {}).filter(([name, profile]) =>
    [name, profile.host, profile.path].some((value) => value.toLowerCase().includes(term)),
  )
  profiles.sort(
    ([a], [b]) => Number(b === config?.default) - Number(a === config?.default) || a.localeCompare(b),
  )
  const nav = useResourceNavigation("registry", [], !!config)
  if (nav.id) {
    const profile = config && Object.hasOwn(config.profiles, nav.id) ? config.profiles[nav.id] : undefined
    return (
      <ResourcePage name="Registry" back="Registries" close={nav.close}>
        {query.error ? (
          <p role="alert">{query.error.message}</p>
        ) : profile ? (
          <div className="min-w-0 space-y-4">
            <h2 className="break-all text-lg font-semibold">{nav.id}</h2>
            <p className="break-all font-mono text-sm">
              {profile.host}/{profile.path}
            </p>
            <p className={hint}>Verified on save · {formatDateTime(profile.verified)}</p>
            <RegistryImages key={nav.id} name={nav.id} />
          </div>
        ) : (
          <p role="status">{config ? "Registry unavailable." : "Loading…"}</p>
        )}
      </ResourcePage>
    )
  }
  function open(name: string) {
    if (config) setEdit({ name, config })
    setMessage("")
  }
  return (
    <div className="grid min-w-0 gap-5">
      <PageHeading
        title="Registries"
        demo={false}
        action={
          !edit && (
            <>
              <Refresh updated={query.dataUpdatedAt} />
              <Button asChild variant="outline">
                <Link to="/activity?resource=registry">Registry history</Link>
              </Button>
              <Button onClick={() => open("")} disabled={!config}>
                New registry
              </Button>
            </>
          )
        }
      />
      <QueryFeedback query={query} />
      {message && (
        <p role="status" className={hint}>
          {message}
        </p>
      )}
      {edit && (
        <RegistryForm
          {...edit}
          close={(msg) => {
            setEdit(undefined)
            setMessage(msg ?? "")
            if (msg) setSearch("")
          }}
        />
      )}
      {config && !edit && !Object.keys(config.profiles).length && (
        <Card className="p-5">
          <CardTitle>No Portal registries yet</CardTitle>
          <CardDescription>Existing file-based rules and manual credentials remain active.</CardDescription>
        </Card>
      )}
      {config && !edit && Object.keys(config.profiles).length > 0 && (
        <>
          <SearchField
            label="Search registries"
            placeholder="Search registry, host or scope"
            value={search}
            onChange={setSearch}
          />
          <div className="min-w-0 divide-y rounded-xl border bg-card text-sm">
            <div className="hidden gap-3 px-4 py-2 text-xs font-medium text-muted-foreground @3xl/main:grid @3xl/main:grid-cols-[1fr_1.4fr_1fr_1fr_4rem]">
              <span>Registry</span>
              <span>Host</span>
              <span>Repository scope</span>
              <span>Verified on save</span>
            </div>
            {profiles.map(([name, p]) => (
              <div
                key={name}
                className="grid min-w-0 grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 px-4 py-3 [overflow-wrap:anywhere] @3xl/main:grid-cols-[1fr_1.4fr_1fr_1fr_4rem]"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <button
                    className="focus-ring text-left font-semibold text-primary hover:underline"
                    data-resource-key={name}
                    onClick={() => nav.open(name)}
                  >
                    {name}
                  </button>
                  {config.default === name && (
                    <span className="rounded bg-muted px-2 py-0.5 text-xs">Default</span>
                  )}
                </div>
                <span className="col-start-1 font-mono text-xs @3xl/main:col-auto">{p.host}</span>
                <span className="col-start-1 font-mono text-xs @3xl/main:col-auto">
                  <span className="@3xl/main:hidden">Scope · </span>
                  {p.path || "All repositories"}
                </span>
                <span className="col-start-1 text-xs text-muted-foreground @3xl/main:col-auto">
                  <span className="@3xl/main:hidden">Verified on save · </span>
                  <RelativeTime time={Date.parse(p.verified)} />
                </span>
                <Button
                  className="col-start-2 row-start-1 justify-self-end @3xl/main:col-auto @3xl/main:row-auto"
                  size="sm"
                  variant="outline"
                  aria-label={"Edit " + name}
                  onClick={() => open(name)}
                >
                  Edit
                </Button>
              </div>
            ))}
            {!profiles.length && <EmptyState message="No matching registries." />}
          </div>
        </>
      )}
    </div>
  )
}
