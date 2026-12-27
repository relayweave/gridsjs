import type { Exports } from "./entries"

type Target = string | { readonly [condition: string]: Target } | null

/** Every file an `exports` map points at. */
function targetsOf(target: Target): string[] {
  if (target === null) return []

  return typeof target === "string"
    ? [target]
    : Object.values(target).flatMap(targetsOf)
}

const REQUIRED = ["package.json", "LICENSE", "README.md"]
const FORBIDDEN = /(^|\/)(src|test|node_modules)\/|\.tsbuildinfo$|\.test\.js$/

/**
 * What is wrong with a tarball, from its file list: the licence and readme must
 * ship, sources and tests must not, and every file `exports` names must exist.
 */
export function contentsProblems(
  manifest: Exports,
  files: readonly string[],
): string[] {
  const shipped = new Set(files.map((file) => file.replace(/^package\//, "")))
  const problems: string[] = []

  for (const file of REQUIRED) {
    if (!shipped.has(file)) problems.push(`missing ${file}`)
  }

  for (const file of shipped) {
    // `svelte-package` keeps the library's own `src` folder name inside `dist`.
    if (FORBIDDEN.test(file) && !file.startsWith("dist/")) {
      problems.push(`should not ship ${file}`)
    }
  }

  for (const target of Object.values(manifest.exports ?? {}).flatMap(
    targetsOf,
  )) {
    if (!shipped.has(target.replace(/^\.\//, ""))) {
      problems.push(`exports names ${target}, which is not in the tarball`)
    }
  }

  return problems
}
