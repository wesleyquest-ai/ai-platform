import { FilterOptions } from "./filter-options"
import {PageToolbar} from "@/components/common/page-toolbar"
import { Choice, ClearFilters, ScopeFilters, SearchField } from "./filters"

type Props = {
  kind: "pipelines" | "deployments"
  q: string
  environment: string
  project: string
  projects?: string[]
  sort: string
  status: string
  change: (key: string, value: string) => void
  clear: () => void
}

export function EnvironmentFilters({
  kind,
  q,
  environment,
  project,
  projects,
  sort,
  status,
  change,
  clear,
}: Props) {
  const services = kind === "deployments"
  return (
    <PageToolbar>
      <SearchField
        label={"Search " + kind}
        placeholder={services ? "Search service, image or revision" : undefined}
        value={q}
        maxLength={200}
        onChange={(v) => change("q", v)}
      />
      <FilterOptions count={[environment,projects && project,sort].filter(Boolean).length}>
      <ScopeFilters environment={environment} project={project} projects={projects} change={change} />
      <Choice
        label={"Sort " + kind}
        value={sort}
        onChange={(v) => change("sort", v)}
        options={
          services
            ? [
                ["", "Attention first"],
                ["name", "Name"],
                ["recent", "Most recent"],
              ]
            : [
                ["", "Name"],
                ["failed", "Failed first"],
                ["recent", "Most recent"],
              ]
        }
      />
      </FilterOptions>
      {(q || environment || sort || status || (projects && project)) && <ClearFilters clear={clear} />}
    </PageToolbar>
  )
}
