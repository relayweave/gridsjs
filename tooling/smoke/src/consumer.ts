import type { Entry } from "./entries"

/**
 * The oldest TypeScript the published declarations are promised to work with.
 * `NoInfer` arrived in 5.4, and the declarations use it. The README of every
 * package must say the same.
 */
export const MIN_TYPESCRIPT = "5.4.5"

/**
 * `@types/node` is written for recent compilers: the current one does not
 * compile under {@link MIN_TYPESCRIPT}. This is the release of its older line
 * that does, installed beside it as `@types-min/node`.
 */
export const MIN_NODE_TYPES = "20.19.0"

/** How a consumer resolves imports: a bundler, or Node itself. */
export type Resolution = "bundler" | "nodenext"

/**
 * - `browser`: the DOM library, every entry point.
 * - `server`: no DOM library, only Node's typings; what a Node service that
 *   reads and validates stored layouts sees.
 */
export type Project = "browser" | "server"

export interface Variant {
  resolution: Resolution
  project: Project
  /** `min` is {@link MIN_TYPESCRIPT}; `current` is the repository's compiler. */
  compiler: "current" | "min"
}

export const variantName = (variant: Variant): string =>
  `${variant.compiler} / ${variant.resolution} / ${variant.project}`

/** `minimum: false` leaves out the oldest compiler, when it could not be had. */
export function variants(minimum: boolean): Variant[] {
  const all: Variant[] = []

  for (const compiler of minimum
    ? (["current", "min"] as const)
    : (["current"] as const)) {
    for (const resolution of ["bundler", "nodenext"] as const) {
      for (const project of ["browser", "server"] as const) {
        all.push({ resolution, project, compiler })
      }
    }
  }

  return all
}

/**
 * The strictest settings a consumer can reasonably have. `skipLibCheck` stays
 * off so that errors inside the published declarations surface; so does
 * `exactOptionalPropertyTypes`, which changes what optional properties accept.
 */
export function tsconfigFor(variant: Variant): object {
  const next = variant.resolution === "nodenext"
  const current = variant.compiler === "current"

  return {
    compilerOptions: {
      target: "ES2022",
      // `lib.es2024` only exists from TypeScript 5.7.
      lib:
        variant.project === "browser"
          ? [current ? "ES2024" : "ES2023", "DOM", "DOM.Iterable"]
          : [current ? "ES2024" : "ES2023"],
      types: variant.project === "server" ? ["node"] : [],
      ...(variant.project === "server" && !current
        ? { typeRoots: ["./node_modules/@types-min"] }
        : {}),
      module: next ? "NodeNext" : "ESNext",
      moduleResolution: next ? "NodeNext" : "Bundler",
      jsx: "react-jsx",
      strict: true,
      exactOptionalPropertyTypes: true,
      noUncheckedIndexedAccess: true,
      verbatimModuleSyntax: true,
      skipLibCheck: false,
      // Resolves `import "pkg/styles.css"` to its declaration file (5.6+).
      ...(current ? { noUncheckedSideEffectImports: true } : {}),
      noEmit: true,
    },
    include: [`src/${variant.project}/**/*`],
  }
}

/** A type-only import of every entry point, so each one must resolve. */
export function entryTypesFile(entries: readonly Entry[]): string {
  const lines = entries.flatMap(({ specifier, kind }, index) => {
    if (kind === "style") return `import "${specifier}"`

    // JSON cannot be imported as a namespace without attributes, and its
    // resolution is checked at run time.
    return kind === "json"
      ? []
      : `import type * as entry${index} from "${specifier}"`
  })

  return `${[...lines, "export {}"].join("\n")}\n`
}

/**
 * A script that imports every entry point the way Node does, and says which
 * ones failed. Svelte entries are left to the Svelte compiler's own run.
 */
export function importScript(entries: readonly Entry[]): string {
  const checks = entries.flatMap(({ specifier, kind }) => {
    const label = JSON.stringify(specifier)

    switch (kind) {
      case "module":
        return `await attempt(${label}, async () => {
  const entry = await import(${label})

  if (Object.keys(entry).length === 0) throw new Error("exports nothing")
})`
      case "style":
        return `await attempt(${label}, () => access(require.resolve(${label})))`
      case "json":
        return `await attempt(${label}, () => {
  if (typeof require(${label}).version !== "string") throw new Error("no version")
})`
      case "svelte":
        return []
    }
  })

  return `import { access } from "node:fs/promises"
import { createRequire } from "node:module"
const require = createRequire(import.meta.url)
const failures = []

async function attempt(specifier, check) {
  try {
    await check()
  } catch (error) {
    failures.push(\`\${specifier}: \${error instanceof Error ? error.message : error}\`)
  }
}

${checks.join("\n\n")}

if (failures.length > 0) {
  console.error(failures.join("\\n"))
  process.exit(1)
}

console.log("imported ${checks.length} entry points")
`
}

/**
 * The oldest Node every package admits to, from `engines` ranges that start
 * with `>=`. Anything else cannot be turned into a version to test, so it is
 * refused rather than guessed at.
 */
export function minimumNode(ranges: readonly (string | undefined)[]): string {
  const versions = ranges.map((range) => {
    const match = /^>=(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(range ?? "")

    if (!match) throw new Error(`engines.node "${range}" must be ">=X.Y"`)

    return [match[1], match[2] ?? "0", match[3] ?? "0"].map(Number) as [
      number,
      number,
      number,
    ]
  })
  const newest = versions.reduce((a, b) =>
    (a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) > 0 ? a : b,
  )

  return newest.join(".")
}
