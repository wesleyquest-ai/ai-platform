import { fileURLToPath, URL } from "node:url"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig, loadEnv } from "vite"

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "PORTAL_")
  return {
    plugins: [react(), tailwindcss()],
    resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
    build: {
      rollupOptions: {
        onwarn(warning, warn) {
          if (
            warning.code === "CIRCULAR_DEPENDENCY" &&
            warning.ids?.some((id) => id.includes("/src/") && !id.includes("/node_modules/"))
          )
            throw new Error(warning.message)
          warn(warning)
        },
        output: {
          manualChunks: {
            router: ["react-router"],
            charts: ["recharts"],
            tables: ["@tanstack/react-table"],
            queries: ["@tanstack/react-query"],
          },
        },
      },
    },
    server: { proxy: { "/api": { target: env.PORTAL_API_TARGET || "http://127.0.0.1:8000" } } },
  }
})
