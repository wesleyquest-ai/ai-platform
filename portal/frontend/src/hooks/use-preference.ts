import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { sessionQuery } from "@/features/auth/api"

export function useVisibility(name: string, initial = true) {
  const id = useQuery(sessionQuery).data?.user?.id
  const key = "portal-" + name + ":" + id
  const [settings, setSettings] = useState<Record<string, boolean>>({})
  function read() {
    try {
      const value = localStorage.getItem(key)
      return value === null ? initial : value !== "hidden"
    } catch { return initial }
  }
  function set(visible: boolean) {
    setSettings(prev => ({ ...prev, [key]: visible }))
    if (id) try { localStorage.setItem(key, visible ? "visible" : "hidden") } catch { /* Optional preference */ }
  }
  return [settings[key] ?? read(), set] as const
}
