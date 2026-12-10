import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { App } from "@/app/App"
import "@fontsource-variable/geist/wght.css"
import "./index.css"

const preference = localStorage.getItem("portal-theme")
const dark = preference ? preference === "dark" : matchMedia("(prefers-color-scheme: dark)").matches
document.documentElement.classList.toggle("dark", dark)

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>)
