import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { sessionQuery } from "@/features/auth/api"

export function usePreference(name: string, initial = "") {
  const id = useQuery(sessionQuery).data?.user?.id
  const key = "portal-" + name + ":" + id
  const [settings, setSettings] = useState<Record<string, string>>({})
  function read() {
    try {
      const value = localStorage.getItem(key)
      return value ?? initial
    } catch {
      return initial
    }
  }
  function set(value: string) {
    setSettings((prev) => ({ ...prev, [key]: value }))
    if (id)
      try {
        localStorage.setItem(key, value)
      } catch {
        /* Optional preference */
      }
  }
  return [settings[key] ?? read(), set] as const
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
