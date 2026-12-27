// A production build of an application that imports the stylesheet, as an
// application does. (Vite keeps a stylesheet whatever `sideEffects` says; the
// core's tests check that declaration for bundlers that do not.)
import { build } from "vite"

const result = await build({
  root: new URL(".", import.meta.url).pathname,
  configFile: false,
  logLevel: "error",
  build: { write: false, minify: true },
})
const assets = (Array.isArray(result) ? result : [result]).flatMap(
  ({ output }) => output,
)
const css = assets
  .filter(({ fileName }) => fileName.endsWith(".css"))
  .map(({ source }) => String(source))
  .join("")

if (!css.includes(".rg-grid")) {
  throw new Error("the grid's stylesheet is missing from the production build")
}

console.log("the production build includes the stylesheet")
