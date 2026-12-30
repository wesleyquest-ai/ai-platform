import { useLayoutEffect, useRef } from "react"

export function useActiveScroll<T extends HTMLElement>(value?: string) {
  const tabs = useRef<T>(null)
  useLayoutEffect(() => {
    const list = tabs.current
    if (!list) return
    function ensure(list: T) {
      const active = list.querySelector('[aria-selected="true"], [aria-current="page"]')
      if (!active) return
      const bounds = list.getBoundingClientRect()
      const item = active.getBoundingClientRect()
      if (item.right > bounds.right) list.scrollLeft += item.right - bounds.right + 4
      else if (item.left < bounds.left) list.scrollLeft -= bounds.left - item.left + 4
    }
    ensure(list)
    const resize = new ResizeObserver(() => ensure(list))
    resize.observe(list)
    return () => resize.disconnect()
  }, [value])
  return tabs
}
