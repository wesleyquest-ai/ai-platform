import { useSyncExternalStore } from "react"

export function useMediaQuery(query: string) {
  const media = window.matchMedia(query)
  return useSyncExternalStore(
    (callback) => {
      media.addEventListener("change", callback)
      return () => media.removeEventListener("change", callback)
    },
    () => media.matches,
  )
}
export function useIsMobile() {
  return useMediaQuery("(max-width: 767px)")
}
