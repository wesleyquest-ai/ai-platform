export type EnvironmentGroup<T> = { dev?: T; prod?: T }

export function groupByEnvironment<T extends { environment?: string }>(
  rows: T[],
  keyFor: (row: T) => string,
) {
  const groups = new Map<string, EnvironmentGroup<T>>()
  for (const row of rows) {
    const env = row.environment ?? "dev"
    if (env !== "dev" && env !== "prod") continue
    const key = keyFor(row)
    const group = groups.get(key) ?? {}
    group[env] = row
    groups.set(key, group)
  }
  return groups
}
