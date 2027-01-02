import { readPreference } from "@/lib/storage"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { App } from "@/app/application"
import "@fontsource-variable/geist/wght.css"
import "./index.css"

// A deployment can retire lazy chunks still referenced by an open tab.
// Limit automatic recovery so an outage leaves a usable manual retry.
window.addEventListener("vite:preloadError", event => {
  const key = "portal-last-preload-retry"
  try {
    if (Date.now() - Number(sessionStorage.getItem(key)) < 60_000) return
    sessionStorage.setItem(key, String(Date.now()))
  } catch {
    return
  }
  event.preventDefault()
  window.location.reload()
})

const preference = readPreference("portal-theme")
const dark = preference ? preference === "dark" : matchMedia("(prefers-color-scheme: dark)").matches
document.documentElement.classList.toggle("dark", dark)

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>)
