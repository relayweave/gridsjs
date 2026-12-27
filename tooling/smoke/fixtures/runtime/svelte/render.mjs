// Svelte components are shipped as source, so they are compiled the way an
// application's own build compiles them.
import { svelte } from "@sveltejs/vite-plugin-svelte"
import { createServer } from "vite"

const server = await createServer({
  configFile: false,
  logLevel: "error",
  appType: "custom",
  server: { middlewareMode: true },
  optimizeDeps: { noDiscovery: true },
  plugins: [svelte()],
})

try {
  // Every Svelte entry point is loaded; the specifiers are the arguments.
  for (const entry of process.argv.slice(2)) {
    const exported = await server.ssrLoadModule(entry)

    if (Object.keys(exported).length === 0)
      throw new Error(`${entry} exports nothing`)
  }

  const app = await server.ssrLoadModule("/runtime/svelte/App.svelte")
  const { render } = await server.ssrLoadModule("svelte/server")
  const { body } = render(app.default)

  // Items come alive on the client; the server holds the grid's height open.
  if (!body.includes("--rg-reserved")) {
    throw new Error(`the server markup reserves no space:\n${body}`)
  }

  console.log("svelte rendered on the server")
} finally {
  await server.close()
}
