export function filterParams(current: URLSearchParams, key: string, value: string, reset: string[] = []) {
  const next = new URLSearchParams(current)
  for (const name of reset) next.delete(name)
  if (value) next.set(key, value)
  else next.delete(key)
  return next
}
