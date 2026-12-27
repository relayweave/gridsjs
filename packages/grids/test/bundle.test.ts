// @vitest-environment node
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { fileURLToPath, pathToFileURL } from "node:url"
import { gzipSync } from "node:zlib"
import { build, type Plugin } from "esbuild"
import { describe, expect, it } from "vitest"

/**
 * Each package is bundled the way an application would: by its own name, through
 * its `exports` and `sideEffects`, from the built `dist` that `pnpm pack` would
 * publish. The packages have to be built first.
 */
const packageDir = (name: string): string =>
  fileURLToPath(new URL(`../../${name}/`, import.meta.url))

const CORE = packageDir("grids")
const OUTSIDE = ["react", "react-dom", "vue", "svelte"]

interface Output {
  /** Gzipped bytes. */
  size: number
  path: string
  /** Source files that contributed anything, relative to their `dist`. */
  inputs: string[]
}

/** The two functions of `svelte/compiler` used here; that package is not ours. */
interface SvelteCompiler {
  compile(
    source: string,
    options: { filename: string; generate: "client"; css: "external" },
  ): { js: { code: string } }
  compileModule(
    source: string,
    options: { filename: string; generate: "client" },
  ): { js: { code: string } }
}

/** Svelte ships components as source, so a bundler needs the compiler. */
async function svelteCompiler(): Promise<Plugin> {
  const resolve = createRequire(`${packageDir("grids-svelte")}package.json`)
  const { compile, compileModule } = (await import(
    pathToFileURL(resolve.resolve("svelte/compiler")).href
  )) as SvelteCompiler

  return {
    name: "svelte",
    setup(compiler) {
      compiler.onLoad({ filter: /\.svelte$/ }, async ({ path }) => {
        const { readFile } = await import("node:fs/promises")
        const { js } = compile(await readFile(path, "utf8"), {
          filename: path,
          generate: "client",
          css: "external",
        })

        return {
          contents: js.code,
          loader: "js",
          resolveDir: path.replace(/[^/]+$/, ""),
        }
      })
      compiler.onLoad({ filter: /\.svelte\.js$/ }, async ({ path }) => {
        const { readFile } = await import("node:fs/promises")
        const { js } = compileModule(await readFile(path, "utf8"), {
          filename: path,
          generate: "client",
        })

        return {
          contents: js.code,
          loader: "js",
          resolveDir: path.replace(/[^/]+$/, ""),
        }
      })
    },
  }
}

/** Bundle what a consumer would write, resolving from inside `from`. */
async function bundle(
  code: string,
  options: { from?: string; splitting?: boolean; plugins?: Plugin[] } = {},
): Promise<Output[]> {
  const { outputFiles, metafile } = await build({
    stdin: { contents: code, resolveDir: options.from ?? CORE },
    bundle: true,
    minify: true,
    format: "esm",
    target: "es2022",
    write: false,
    metafile: true,
    splitting: options.splitting ?? false,
    external: OUTSIDE,
    plugins: options.plugins ?? [],
    logLevel: "silent",
    outdir: "out",
  })

  return outputFiles.map((file) => {
    const output = Object.entries(metafile.outputs).find(([path]) =>
      file.path.endsWith(path.replace(/^out\//, "")),
    )![1]

    return {
      size: gzipSync(file.contents).length,
      path: file.path,
      inputs: Object.entries(output.inputs)
        .filter(([, { bytesInOutput }]) => bytesInOutput > 0)
        .map(([path]) => path.replace(/^.*dist\//, "")),
    }
  })
}

const script = (outputs: Output[]): Output =>
  outputs.find((output) => output.path.endsWith(".js"))!
const style = (outputs: Output[]): Output | undefined =>
  outputs.find((output) => output.path.endsWith(".css"))

/**
 * Fails with the measured size in the message, so the budget can be moved on
 * purpose. `BUNDLE_REPORT=1` prints every size, passing or not.
 */
function measured(name: string, size: number, limit: number): number {
  if (process.env["BUNDLE_REPORT"]) {
    console.log(`${name}: ${size} B (budget ${limit})`)
  }

  if (size >= limit) {
    throw new Error(`${name} is ${size} B gzipped; its budget is ${limit} B`)
  }

  return size
}

const CORE_ENTRY = `export { createGrid } from "@relayweave/grids"`

describe("bundle size", () => {
  // Gzipped ceilings for the core plus one feature. Raise them on purpose only.
  it.each([
    ["core", CORE_ENTRY, 11800],
    ["layout only", `export { gravity } from "@relayweave/grids/layout"`, 1500],
    [
      "persistence",
      `export { persist, createLayoutStore, httpRemote } from "@relayweave/grids/persistence"`,
      6900,
    ],
    [
      "drag",
      `${CORE_ENTRY}; export { drag } from "@relayweave/grids/drag"`,
      16600,
    ],
    [
      "resize",
      `${CORE_ENTRY}; export { resize } from "@relayweave/grids/resize"`,
      14300,
    ],
  ])("%s stays within budget", async (name, code, limit) => {
    const { size } = script(await bundle(code))

    expect(measured(name, size, limit)).toBeLessThan(limit)
  })

  it.each([
    [
      "the whole layout surface",
      `export * from "@relayweave/grids/layout"`,
      4000,
    ],
    [
      "the whole persistence surface",
      `export * from "@relayweave/grids/persistence"`,
      7000,
    ],
  ])("%s stays within budget", async (name, code, limit) => {
    const { size } = script(await bundle(code))

    expect(measured(name, size, limit)).toBeLessThan(limit)
  })

  it.each([
    ["react", "grids-react", 14900],
    ["vue", "grids-vue", 14900],
    ["svelte", "grids-svelte", 15200],
  ])(
    "the %s adapter, with the core, stays within budget",
    async (name, directory, limit) => {
      const plugins = name === "svelte" ? [await svelteCompiler()] : []
      const outputs = await bundle(
        `export { Grid } from "@relayweave/${directory}"`,
        {
          from: packageDir(directory),
          plugins,
        },
      )

      const { size } = script(outputs)

      expect(measured(`${name} adapter`, size, limit)).toBeLessThan(limit)
    },
  )

  it("pays for nothing that was not imported", async () => {
    const { inputs } = script(await bundle(CORE_ENTRY))

    expect(inputs.filter((path) => path.startsWith("plugins/"))).toEqual([])
    expect(inputs).not.toContain("layout/flow.js")
    expect(inputs).not.toContain("adapter.js")
  })

  it("puts deferred plugins in chunks of their own", async () => {
    const outputs = await bundle(
      `import { createGrid } from "@relayweave/grids"
       import { defer } from "@relayweave/grids/defer"
       createGrid(document.body, { plugins: [
         defer(() => import("@relayweave/grids/drag").then((m) => m.drag())),
       ] })`,
      { splitting: true },
    )
    const entry = outputs.find((output) => output.inputs.includes("<stdin>"))!

    expect(entry.inputs).not.toContain("plugins/drag.js")
    expect(
      outputs.some((output) => output.inputs.includes("plugins/drag.js")),
    ).toBe(true)
  })
})

describe("stylesheets", () => {
  // Provisional, like the adapters.
  it.each([
    ["styles.css", 1400],
    ["print.css", 520],
  ])("%s stays within budget", async (file, limit) => {
    const outputs = await bundle(`import "@relayweave/grids/${file}"`)

    const { size } = style(outputs)!

    expect(measured(file, size, limit)).toBeLessThan(limit)
  })

  it("is reachable through the package's own exports", async () => {
    const outputs = await bundle(`import "@relayweave/grids/styles.css"`)

    expect(style(outputs)?.size).toBeGreaterThan(0)
  })

  it("unused code is dropped while the stylesheet stays", async () => {
    const outputs = await bundle(
      `import "@relayweave/grids"
       import "@relayweave/grids/styles.css"`,
    )

    expect(script(outputs).inputs).toEqual([])
    expect(style(outputs)).toBeDefined()
  })
})

/**
 * A stylesheet imported for its own sake has no code to keep it alive, so a
 * bundler that honours `sideEffects` (Rollup, Rolldown, webpack) drops it unless
 * the package says it matters. esbuild keeps it regardless, so this checks the
 * declaration; the smoke test builds with Vite from the packed package.
 */
describe("sideEffects", () => {
  const manifest = JSON.parse(readFileSync(`${CORE}package.json`, "utf8")) as {
    sideEffects: string[] | boolean
    exports: Record<string, string | Record<string, string>>
  }
  const globs = Array.isArray(manifest.sideEffects) ? manifest.sideEffects : []
  const patterns = globs.map(
    (glob) =>
      new RegExp(
        `^${glob
          .replaceAll(/[.+^${}()|[\]\\]/g, "\\$&")
          .replaceAll("**/", "(?:.*/)?")
          .replaceAll("*", "[^/]*")}$`,
      ),
  )
  const files = (extension: string): string[] =>
    Object.values(manifest.exports)
      .flatMap((target) =>
        typeof target === "string" ? [] : Object.values(target),
      )
      .filter((file) => file.endsWith(extension))
      .map((file) => file.replace(/^\.\//, ""))
  const kept = (file: string): boolean => patterns.some((p) => p.test(file))

  it("names a list, so that code can still be shaken", () => {
    expect(Array.isArray(manifest.sideEffects)).toBe(true)
  })

  it("keeps every stylesheet export", () => {
    const sheets = files(".css")

    expect(sheets.length).toBeGreaterThan(0)
    expect(sheets.filter((file) => !kept(file))).toEqual([])
  })

  it("keeps no code export", () => {
    expect(files(".js").filter(kept)).toEqual([])
  })
})
