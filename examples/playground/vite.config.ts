import { readFileSync } from "node:fs"

import { svelte } from "@sveltejs/vite-plugin-svelte"
import react from "@vitejs/plugin-react"
import vue from "@vitejs/plugin-vue"
import { defineConfig } from "vite"

/**
 * With `GRIDS_SRC=1`, run the core from its sources instead of its last build, so
 * that editing the library shows up at once.
 */
function sourceAliases(): { find: RegExp; replacement: string }[] {
  if (!process.env["GRIDS_SRC"]) return []
  const root = new URL("../../packages/grids/", import.meta.url)
  const { exports } = JSON.parse(
    readFileSync(new URL("package.json", root), "utf8"),
  ) as { exports: Record<string, string | Record<string, string>> }

  return Object.entries(exports).flatMap(([path, target]) => {
    const file =
      typeof target === "string"
        ? target
        : (target["import"] ?? target["default"])

    if (!file?.startsWith("./dist/")) return []
    const source = file.replace("/dist/", "/src/").replace(/\.js$/, ".ts")

    return {
      find: new RegExp(`^@relayweave/grids${path.slice(1)}$`),
      replacement: new URL(source, root).pathname,
    }
  })
}

export default defineConfig({
  resolve: { alias: sourceAliases() },
  cacheDir: `node_modules/.vite/${process.env["E2E_PORT"] ?? "default"}`,
  plugins: [react(), vue(), svelte()],
  build: {
    target: "es2024",
    rolldownOptions: {
      input: [
        "index.html",
        "react.html",
        "vue.html",
        "svelte.html",
        "lab.html",
        "tailwind.html",
      ],
    },
  },
})
