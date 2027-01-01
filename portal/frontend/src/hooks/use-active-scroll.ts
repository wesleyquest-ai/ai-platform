import { useLayoutEffect, useRef } from "react"

export function useActiveScroll<T extends HTMLElement>(value?: string) {
  const tabs = useRef<T>(null)
  useLayoutEffect(() => {
    const list = tabs.current
    if (!list) return
    const indicate = () => {
      list.toggleAttribute("data-more-left", list.scrollLeft > 1)
      list.toggleAttribute("data-more-right", list.scrollLeft + list.clientWidth < list.scrollWidth - 1)
    }
    function ensure(list: T) {
      indicate()
      const active = list.querySelector('[aria-selected="true"], [aria-current="page"]')
      if (!active) return
      const bounds = list.getBoundingClientRect()
      const item = active.getBoundingClientRect()
      if (item.right > bounds.right) list.scrollLeft += item.right - bounds.right + 4
      else if (item.left < bounds.left) list.scrollLeft -= bounds.left - item.left + 4
    }
    ensure(list)
    list.addEventListener("scroll", indicate, {passive:true})
    const resize = new ResizeObserver(() => ensure(list))
    resize.observe(list)
    return () => {
      list.removeEventListener("scroll", indicate)
      resize.disconnect()
    }
  }, [value])
  return tabs
}
