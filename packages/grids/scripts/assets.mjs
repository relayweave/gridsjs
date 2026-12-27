// The stylesheets and their declarations are authored, not compiled, so tsc
// never emits them: copy them next to the compiled modules. Run on its own it
// copies once; `watchAssets` keeps the copies current during development.
import { copyFileSync, mkdirSync, readdirSync, watch } from "node:fs"

const isAsset = (file) => /\.css(\.d\.ts)?$/.test(file)

function copyAssets() {
  mkdirSync("dist", { recursive: true })

  for (const file of readdirSync("src").filter(isAsset)) {
    copyFileSync(`src/${file}`, `dist/${file}`)
  }
}

export function watchAssets() {
  return watch("src", (_event, file) => {
    if (file && isAsset(file)) copyAssets()
  })
}

copyAssets()
