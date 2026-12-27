import { describe, expect, it } from "vitest"
import {
  entryTypesFile,
  importScript,
  minimumNode,
  MIN_TYPESCRIPT,
  tsconfigFor,
  variants,
} from "../src/consumer"

describe("variants", () => {
  it("covers both resolutions, with and without the DOM, with both compilers", () => {
    expect(variants(true)).toHaveLength(8)
    expect(
      variants(false).every(({ compiler }) => compiler === "current"),
    ).toBe(true)
  })
})

describe("tsconfigFor", () => {
  it("never skips checking the published declarations", () => {
    for (const variant of variants(true)) {
      const { compilerOptions } = tsconfigFor(variant) as {
        compilerOptions: Record<string, unknown>
      }

      expect(compilerOptions["skipLibCheck"]).toBe(false)
      expect(compilerOptions["exactOptionalPropertyTypes"]).toBe(true)
    }
  })

  it("gives the server project Node's typings and no DOM", () => {
    const { compilerOptions } = tsconfigFor({
      resolution: "nodenext",
      project: "server",
      compiler: "current",
    }) as { compilerOptions: { lib: string[]; types: string[] } }

    expect(compilerOptions.lib).toEqual(["ES2024"])
    expect(compilerOptions.types).toEqual(["node"])
  })

  it("keeps to what the oldest compiler knows", () => {
    const { compilerOptions } = tsconfigFor({
      resolution: "bundler",
      project: "browser",
      compiler: "min",
    }) as { compilerOptions: Record<string, unknown> }

    expect(MIN_TYPESCRIPT).toMatch(/^5\.4\./)
    expect(compilerOptions["lib"]).toEqual(["ES2023", "DOM", "DOM.Iterable"])
    expect(compilerOptions).not.toHaveProperty("noUncheckedSideEffectImports")
  })
})

describe("generated sources", () => {
  const entries = [
    { specifier: "@x/pkg", kind: "module" },
    { specifier: "@x/pkg/styles.css", kind: "style" },
    { specifier: "@x/pkg/package.json", kind: "json" },
    { specifier: "@x/svelte", kind: "svelte" },
  ] as const

  it("imports the types of every entry point except JSON", () => {
    const file = entryTypesFile(entries)

    expect(file).toContain('import type * as entry0 from "@x/pkg"')
    expect(file).toContain('import "@x/pkg/styles.css"')
    expect(file).toContain('import type * as entry3 from "@x/svelte"')
    expect(file).not.toContain("package.json")
  })

  it("imports every entry point Node can, and leaves Svelte to its compiler", () => {
    const script = importScript(entries)

    expect(script).toContain('import("@x/pkg")')
    expect(script).toContain('require.resolve("@x/pkg/styles.css")')
    expect(script).toContain('require("@x/pkg/package.json")')
    expect(script).not.toContain("@x/svelte")
  })
})

describe("minimumNode", () => {
  it("is the newest lower bound any package claims", () => {
    expect(minimumNode([">=20", ">=20.3", ">=18.17.1"])).toBe("20.3.0")
    expect(minimumNode([">=22"])).toBe("22.0.0")
  })

  it("refuses a range it cannot turn into a version", () => {
    expect(() => minimumNode([">=20", "^20.3.0"])).toThrow("engines.node")
    expect(() => minimumNode([undefined])).toThrow("engines.node")
  })
})
