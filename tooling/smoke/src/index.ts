#!/usr/bin/env tsx
/**
 * smoke — use the packages as a consumer would.
 *
 *   pnpm run smoke
 *
 * Builds and packs every public package, checks what the tarballs contain,
 * installs them into a fresh project outside the repository, then imports every
 * entry point in Node, renders each framework adapter on the server, builds an
 * application with Vite, and type-checks the packages under both module
 * resolutions, with and without the DOM library, with the repository's
 * TypeScript and with the oldest one the declarations support. The Node scripts
 * run again under the oldest Node the packages claim in `engines`. Entry points
 * are read from each package's `exports`, so a new one is covered at once.
 *
 *   --skip-build   pack what is already built
 *   --keep         leave the project in place and print where it is
 *   --offline      use only what the pnpm and npm caches already hold, and
 *                  skip the oldest TypeScript and Node if they are missing
 *                  (SMOKE_OFFLINE=1 does too)
 */
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  entryTypesFile,
  importScript,
  minimumNode,
  MIN_NODE_TYPES,
  MIN_TYPESCRIPT,
  tsconfigFor,
  variantName,
  variants,
} from "./consumer"
import { contentsProblems } from "./contents"
import { type Entry, entriesOf } from "./entries"
import { check, outcomes, run } from "./shell"
import {
  fixtures,
  installedVersion,
  pack,
  type Pack,
  publicPackages,
  root,
} from "./workspace"

const flags = new Set(process.argv.slice(2))
const offline = flags.has("--offline") || process.env["SMOKE_OFFLINE"] === "1"

const CONSUMER_DEPENDENCIES = [
  "@sveltejs/vite-plugin-svelte",
  "@types/node",
  "@types/react",
  "@types/react-dom",
  "react",
  "react-dom",
  "svelte",
  "typescript",
  "vite",
  "vue",
]

/** The oldest compiler and its typings: not in the repository, so fetched. */
const MINIMUM = {
  "typescript-min": `npm:typescript@${MIN_TYPESCRIPT}`,
  "@types-min/node": `npm:@types/node@${MIN_NODE_TYPES}`,
}

const configName = (variant: ReturnType<typeof variants>[number]): string =>
  `tsconfig.${variant.compiler}-${variant.resolution}-${variant.project}.json`

function writeManifest(
  directory: string,
  packs: readonly Pack[],
  minimum: boolean,
): void {
  const dependencies = Object.fromEntries(
    packs.map(({ manifest, tarball }) => [manifest.name, `file:${tarball}`]),
  )
  const tools = Object.fromEntries(
    CONSUMER_DEPENDENCIES.map((name) => [name, installedVersion(name)]),
  )

  writeFileSync(
    join(directory, "package.json"),
    JSON.stringify({
      name: "smoke-consumer",
      private: true,
      type: "module",
      dependencies: { ...dependencies, ...tools, ...(minimum ? MINIMUM : {}) },
    }),
  )
}

function writeSources(
  directory: string,
  entries: readonly Entry[],
  minimum: boolean,
): void {
  cpSync(fixtures, directory, { recursive: true })
  writeFileSync(
    join(directory, "src", "browser", "entries.ts"),
    entryTypesFile(entries),
  )
  writeFileSync(
    join(directory, "runtime", "imports.mjs"),
    importScript(entries),
  )

  for (const variant of variants(minimum)) {
    writeFileSync(
      join(directory, configName(variant)),
      JSON.stringify(tsconfigFor(variant), null, 2),
    )
  }
}

function install(directory: string): boolean {
  const result = run(
    "pnpm",
    [
      "install",
      "--ignore-workspace",
      "--ignore-scripts",
      offline ? "--offline" : "--prefer-offline",
    ],
    directory,
  )

  if (!result.ok && !offline) {
    throw new Error(`installing the packages failed\n${result.output}`)
  }

  return result.ok
}

/** The oldest Node the packages claim, fetched; `undefined` if it cannot be. */
function fetchOldestNode(
  scratch: string,
  packs: readonly Pack[],
): string | undefined {
  const version = minimumNode(
    packs.map(({ manifest }) => manifest.engines?.node),
  )
  const prefix = join(scratch, "node")
  const fetched = run(
    "npm",
    [
      "install",
      "--prefix",
      prefix,
      "--no-audit",
      "--no-fund",
      offline ? "--offline" : "--prefer-offline",
      `node@${version}`,
    ],
    scratch,
  )

  if (fetched.ok) {
    return join(prefix, "node_modules", "node", "bin", "node")
  }

  if (!offline)
    throw new Error(`fetching node ${version} failed\n${fetched.output}`)

  console.log(`SKIPPED node ${version}: not in the npm cache`)
}

/** What a registry would hand out: the licence and the files `exports` names. */
function checkTarballs(packs: readonly Pack[]): void {
  const licence = readFileSync(join(root, "LICENSE"), "utf8")

  for (const { manifest, tarball } of packs) {
    check(`${manifest.name} tarball`, () => {
      const listing = run("tar", ["-tzf", tarball], root)
      const shipped = run("tar", ["-xOzf", tarball, "package/LICENSE"], root)

      if (!listing.ok) return listing

      const problems = contentsProblems(manifest, listing.output.split("\n"))

      if (shipped.ok && shipped.output !== licence.trim()) {
        problems.push("LICENSE differs from the repository's")
      }

      return { ok: problems.length === 0, output: problems.join("\n") }
    })
  }
}

function runChecks(
  directory: string,
  entries: readonly Entry[],
  options: { minimum: boolean; oldestNode: string | undefined },
): void {
  const svelte = entries
    .filter(({ kind }) => kind === "svelte")
    .map(({ specifier }) => specifier)
  const nodes = [
    { label: "", binary: process.execPath },
    ...(options.oldestNode
      ? [{ label: " on the oldest Node", binary: options.oldestNode }]
      : []),
  ]

  for (const { label, binary } of nodes) {
    const node = (script: string) => () => run(binary, [script], directory)

    check(
      `import every entry point in Node${label}`,
      node("runtime/imports.mjs"),
    )
    check(`react renders on the server${label}`, node("runtime/react.mjs"))
    check(`vue renders on the server${label}`, node("runtime/vue.mjs"))
  }

  // The Svelte compiler needs a newer Node than the packages themselves do.
  check("svelte renders on the server", () =>
    run(process.execPath, ["runtime/svelte/render.mjs", ...svelte], directory),
  )

  check("a Vite production build includes the stylesheet", () =>
    run(process.execPath, ["runtime/vite/build.mjs"], directory),
  )

  for (const variant of variants(options.minimum)) {
    const compiler =
      variant.compiler === "min" ? "typescript-min" : "typescript"

    check(`types: ${variantName(variant)}`, () =>
      run(
        process.execPath,
        [
          join("node_modules", compiler, "bin", "tsc"),
          "-p",
          configName(variant),
        ],
        directory,
      ),
    )
  }
}

/** Pack, install and check in a project of its own, away from the repository. */
function consume(scratch: string): void {
  const tarballs = join(scratch, "tarballs")
  const consumer = join(scratch, "consumer")

  mkdirSync(tarballs)
  mkdirSync(consumer)

  const packs = publicPackages().map(({ directory, manifest }) =>
    pack(directory, manifest, tarballs),
  )
  const entries = packs.flatMap(({ manifest }) => entriesOf(manifest))

  checkTarballs(packs)
  writeManifest(consumer, packs, true)

  // Offline, the oldest compiler may simply not be in the store.
  const minimum = install(consumer)

  if (!minimum) {
    console.log("SKIPPED the oldest TypeScript: not in the pnpm store")
    writeManifest(consumer, packs, false)
    install(consumer)
  }

  writeSources(consumer, entries, minimum)
  runChecks(consumer, entries, {
    minimum,
    oldestNode: fetchOldestNode(scratch, packs),
  })
}

function main(): void {
  if (!flags.has("--skip-build")) {
    const built = run(
      "pnpm",
      ["exec", "turbo", "run", "build", "--filter=./packages/*"],
      root,
    )

    if (!built.ok) throw new Error(`build failed\n${built.output}`)
  }

  const scratch = mkdtempSync(join(tmpdir(), "grids-smoke-"))

  try {
    consume(scratch)
  } finally {
    if (flags.has("--keep")) console.log(`kept ${scratch}`)
    else rmSync(scratch, { recursive: true, force: true })
  }

  const failed = outcomes.filter(({ ok }) => !ok)

  console.log(
    `\n${outcomes.length - failed.length} of ${outcomes.length} checks passed`,
  )

  if (failed.length > 0) process.exitCode = 1
}

main()
