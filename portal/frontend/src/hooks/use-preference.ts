import { readPreference, savePreference } from "@/lib/storage"
import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { sessionQuery } from "@/features/auth/api"

export function usePreference(name: string, initial = "") {
  const id = useQuery(sessionQuery).data?.user?.id
  const key = "portal-" + name + ":" + id
  const [settings, setSettings] = useState<Record<string, string>>({})
  function set(value: string) {
    setSettings((prev) => ({ ...prev, [key]: value }))
    if (id) savePreference(key, value)
  }
  return [settings[key] ?? readPreference(key) ?? initial, set] as const
}

export function useVisibility(name: string, initial = true) {
  const [value, save] = usePreference(name, initial ? "visible" : "hidden")
  return [value !== "hidden", (visible: boolean) => save(visible ? "visible" : "hidden")] as const
}

export function usePins(scope: string) {
  const [saved, write] = usePreference(scope)
  const pins = new Set(saved.split(",").filter(Boolean))
  function toggle(id: string) {
    const next = new Set(pins)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    write([...next].join(","))
  }
  return { pins, toggle }
}
