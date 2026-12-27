import { SearchField } from "@/components/common/filters"
import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { apiQuery } from "@/lib/api"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

export type ImageChoice = { digest: string; tag?: string }
type Page = { items: { digest: string; tags: string[] }[]; next: string | null }

export function ImagePicker({
  project,
  env,
  repository,
  current,
  value,
  select,
  autoBrowse = false,
  readOnly,
}: {
  project: string
  env: string
  repository: string
  current?: string
  autoBrowse?: boolean
} & (
  | { readOnly: true; value?: never; select?: never }
  | { readOnly?: false; value: ImageChoice; select: (image: ImageChoice) => void }
)) {
  const [browse, setBrowse] = useState(autoBrowse)
  const [pages, setPages] = useState([""])
  const params = new URLSearchParams({ repository, after: pages.at(-1) ?? "" })
  const query = useQuery({
    ...apiQuery<Page>("/projects/" + project + "/services/" + env + "/versions?" + params),
    enabled: browse && !!repository,
    retry: false,
    refetchOnWindowFocus: false,
  })
  const next = query.data?.next
  const [search, setSearch] = useState("")
  const matches = query.data?.items
    .flatMap(({ digest, tags }) => tags.map((tag) => ({ digest, tag })))
    .filter((item) => (item.digest + " " + item.tag).toLowerCase().includes(search.trim().toLowerCase()))
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">Image version</span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!repository || query.isFetching}
          onClick={() => (browse ? void query.refetch() : setBrowse(true))}
        >
          {query.isFetching ? "Loading…" : browse ? "Refresh versions" : "Browse versions"}
        </Button>
      </div>
      {browse && query.isError && (
        <p role="alert" className="text-sm text-destructive">
          {query.error.message}
        </p>
      )}
      {browse && query.data && !query.isError && (
        <>
          <SearchField label="Search tags or digests on this page" value={search} onChange={setSearch} />
          <div className="max-h-56 divide-y overflow-auto rounded-md border">
            {!query.data.items.length && <p className="p-3 text-muted-foreground">No tags available.</p>}
            {query.data.items.length > 0 && !matches?.length && (
              <p role="status" className="p-3">
                No matches on this page.
              </p>
            )}
            {matches?.map((item) =>
              readOnly ? (
                <div key={item.tag} className="grid gap-2 px-3 py-2 sm:grid-cols-[1fr_3fr]">
                  <span className="break-all">{item.tag}</span>
                  <code className="break-all text-xs">{item.digest}</code>
                </div>
              ) : (
                <button
                  type="button"
                  key={item.tag}
                  className="focus-ring flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-muted aria-pressed:bg-accent"
                  disabled={current === item.digest}
                  aria-pressed={value.digest === item.digest && value.tag === item.tag}
                  onClick={() => select(item)}
                >
                  <span className="min-w-0 break-all">{item.tag}</span>
                  <code className="shrink-0 text-xs">
                    {current === item.digest ? "Current · " : ""}
                    {item.digest.slice(7, 19)}
                  </code>
                </button>
              ),
            )}
          </div>
          {(pages.length > 1 || next) && (
            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={pages.length === 1}
                onClick={() => setPages(pages.slice(0, -1))}
              >
                Previous
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!next || pages.includes(next)}
                onClick={() => next && setPages([...pages, next])}
              >
                Next
              </Button>
            </div>
          )}
        </>
      )}
      {!readOnly && (
        <>
          {value.tag && <p className="break-all text-xs">Selected tag · {value.tag}</p>}
          <label className="block">
            New image digest
            <Input
              className="mt-1 font-mono text-xs"
              placeholder="sha256:…"
              value={value.digest}
              onChange={(e) => select({ digest: e.target.value.trim() })}
            />
          </label>
          <p className="text-xs text-muted-foreground">
            Select a published version or paste a SHA-256 digest.
          </p>
        </>
      )}
    </div>
  )
}
