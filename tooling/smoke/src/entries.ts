/** What a consumer can import from a package, and so what must be checked. */
export interface Entry {
  /** The import specifier, e.g. `@relayweave/grids/drag`. */
  specifier: string
  /**
   * - `module`: JavaScript that plain Node can import.
   * - `style`: a stylesheet; resolvable, never importable in Node.
   * - `json`: `package.json`, for tools that read a package's own metadata.
   * - `svelte`: needs the Svelte compiler to be imported at all.
   */
  kind: "module" | "style" | "json" | "svelte"
}

type Target = string | { readonly [condition: string]: Target }

export interface Exports {
  name: string
  exports?: Record<string, Target>
}

function conditionsOf(target: Target): string[] {
  return typeof target === "string"
    ? []
    : Object.entries(target).flatMap(([condition, next]) => [
        condition,
        ...conditionsOf(next),
      ])
}

function kindOf(subpath: string, target: Target): Entry["kind"] {
  if (subpath.endsWith(".css")) return "style"

  if (subpath.endsWith(".json")) return "json"

  return conditionsOf(target).includes("svelte") ? "svelte" : "module"
}

/**
 * Every entry point in a package's `exports`, derived rather than listed, so an
 * entry point added tomorrow is checked tomorrow. Patterns would need the file
 * list to expand; this repository has none, and a new one should fail loudly
 * rather than go unchecked.
 */
export function entriesOf({ name, exports }: Exports): Entry[] {
  if (!exports) throw new Error(`${name} has no "exports"`)

  return Object.entries(exports).map(([subpath, target]) => {
    if (subpath.includes("*")) {
      throw new Error(`${name} exports the pattern ${subpath}; teach smoke`)
    }

    return {
      specifier: subpath === "." ? name : `${name}/${subpath.slice(2)}`,
      kind: kindOf(subpath, target),
    }
  })
}
