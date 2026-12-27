// `tsc --watch` alone leaves `dist` without its stylesheets, or with stale ones.
import { spawn } from "node:child_process"
import { watchAssets } from "./assets.mjs"

const watcher = watchAssets()
const tsc = spawn("tsc", ["-p", "tsconfig.build.json", "--watch"], {
  stdio: "inherit",
})

// Stopping this process must stop the compiler too, not leave it running.
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => tsc.kill(signal))
}

tsc.on("exit", (code) => {
  watcher.close()
  process.exitCode = code ?? 1
})
