// Keep links in previously delivered notifications and bookmarks usable.
export function operationLink(path: string, search: string) {
  const operation = new URLSearchParams(search).get("operation")
  if (operation && (path === "/projects" || path.endsWith("/deployments")))
    return "/activity?" + new URLSearchParams({ operation })
}

export function projectLink(base: string, tab: string, child: string | undefined, params: URLSearchParams, canWork: boolean) {
  if (!["development", "production", "storage", "workloads"].includes(tab)) return
  const next = new URLSearchParams(params)
  const section = child || tab
  const dest = section === "development" && canWork
    ? "workspaces"
    : ["production", "deployments"].includes(section) ? "deployments" : "resources"
  if (dest !== "workspaces") next.set("env", tab === "production" ? "prod" : "dev")
  if (section === "storage" || section === "workloads") next.set("section", section)
  return { pathname: base + "/" + dest, search: next.toString() }
}
