import { existsSync, readdirSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import type { Exports } from "./entries"
import { run } from "./shell"

export interface Manifest extends Exports {
  version: string
  private?: boolean
  engines?: { node?: string }
}

export interface Pack {
  manifest: Manifest
  tarball: string
}

const here = dirname(fileURLToPath(import.meta.url))

export const root = join(here, "..", "..", "..")
export const fixtures = join(here, "..", "fixtures")

function readManifest(directory: string): Manifest {
  return JSON.parse(
    readFileSync(join(directory, "package.json"), "utf8"),
  ) as Manifest
}

/** Every package that gets published. */
export function publicPackages(): { directory: string; manifest: Manifest }[] {
  return readdirSync(join(root, "packages"))
    .map((name) => join(root, "packages", name))
    .filter((directory) => existsSync(join(directory, "package.json")))
    .map((directory) => ({ directory, manifest: readManifest(directory) }))
    .filter(({ manifest }) => manifest.private !== true)
}

/** `pnpm pack` is what `publish` uses, so it is what gets tested. */
export function pack(
  directory: string,
  manifest: Manifest,
  into: string,
): Pack {
  const packed = run("pnpm", ["pack", "--pack-destination", into], directory)

  if (!packed.ok) {
    throw new Error(`pnpm pack failed in ${directory}\n${packed.output}`)
  }

  const file = `${manifest.name.replace("@", "").replace("/", "-")}-${manifest.version}.tgz`

  return { manifest, tarball: join(into, file) }
}

/**
 * The version the repository itself uses, so the consumer runs what the
 * packages were developed against, and a store that has them can install
 * without a network.
 */
export function installedVersion(name: string): string {
  const owners = [
    root,
    ...readdirSync(join(root, "packages")).map((dir) =>
      join(root, "packages", dir),
    ),
    join(root, "examples", "playground"),
  ]

  for (const owner of owners) {
    const file = join(owner, "node_modules", name, "package.json")

    if (existsSync(file)) return readManifest(dirname(file)).version
  }

  throw new Error(`${name} is not installed in the workspace`)
}
