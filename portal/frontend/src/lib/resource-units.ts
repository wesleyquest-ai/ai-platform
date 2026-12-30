// API values are whole millicores and MiB. Never round a configuration value.
export function scale(key: string) {
  return key === "cpu" ? 1000 : key === "memory" ? 1024 : 1
}

export function bounds(key: string, min: number, max: number) {
  const factor = scale(key)
  return { min: min / factor, max: max / factor, step: 1 / factor }
}

export function toApi(key: string, input: HTMLInputElement) {
  const value = input.valueAsNumber
  const integer = Math.round(value * scale(key))
  input.setCustomValidity(
    input.value && value !== integer / scale(key)
      ? key === "memory"
        ? "Use multiples of 1/1024 GiB, e.g. 0.125 GiB."
        : "Check the resource increment."
      : "",
  )
  return Number.isFinite(integer) ? integer : 0
}
