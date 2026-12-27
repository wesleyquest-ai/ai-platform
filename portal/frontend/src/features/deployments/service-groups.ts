import { attention, progressing, type Release } from "./api"

export type Group = { dev?: Release; prod?: Release }
function priority(row?: Release) {
  return !row ? 3 : attention(row) ? 0 : progressing(row) ? 1 : 2
}

export function primary({ dev, prod }: Group) {
  if (prod && attention(prod)) return prod
  return priority(prod) < priority(dev) ? prod! : dev!
}

export function groupServices(rows: Release[], all: Release[], pins: Set<string>) {
  function grouped(releases: Release[]) {
    const groups = new Map<string, Group>()
    for (const row of releases) {
      const key = row.project + "/" + row.service
      groups.set(key, { ...groups.get(key), [row.environment]: row })
    }
    return groups
  }
  const groups = grouped(rows)
  const complete = grouped(all)
  const sorted = [...groups].sort(
    ([a], [b]) =>
      Number(pins.has(b)) - Number(pins.has(a)) ||
      priority(primary(complete.get(a)!)) - priority(primary(complete.get(b)!)),
  )
  return { groups, complete, sorted }
}
