import type { Workspace } from "./api"
const sizes = [
  ["Small", 500, 1024],
  ["Medium", 2000, 4096],
  ["Large", 4000, 8192],
] as const
const fields = [
  ["cpu", "CPU (cores)", 100, 128000],
  ["memory", "Memory (GiB)", 256, 1048576],
  ["gpu", "GPU", 0, 16],
  ["home", "Home (GiB)", 1, 4096],
] as const

type Settings = Pick<Workspace, "image" | "cpu" | "memory" | "gpu" | "home">
function lastSettings(saved: string, images: string[]): Settings | undefined {
  if (!saved) return
  try {
    const settings: Settings = JSON.parse(saved)
    if (
      images.includes(settings.image) &&
      fields.every(
        ([key, , min, max]) =>
          Number.isInteger(settings[key]) && settings[key] >= min && settings[key] <= max,
      )
    )
      return settings
  } catch {
    // Ignore unreadable preferences.
  }
}

export type { Settings }
export { fields, sizes, lastSettings }
