import { describe, expect, it } from "vitest"
import { entriesOf } from "../src/entries"

describe("entriesOf", () => {
  it("derives a specifier and a kind for every export", () => {
    expect(
      entriesOf({
        name: "@x/pkg",
        exports: {
          ".": { types: "./a.d.ts", import: "./a.js" },
          "./drag": { types: "./d.d.ts", import: "./d.js" },
          "./styles.css": { types: "./s.css.d.ts", default: "./s.css" },
          "./package.json": "./package.json",
        },
      }),
    ).toEqual([
      { specifier: "@x/pkg", kind: "module" },
      { specifier: "@x/pkg/drag", kind: "module" },
      { specifier: "@x/pkg/styles.css", kind: "style" },
      { specifier: "@x/pkg/package.json", kind: "json" },
    ])
  })

  it("marks entries that need the Svelte compiler", () => {
    expect(
      entriesOf({
        name: "@x/svelte",
        exports: {
          ".": { types: "./t.d.ts", svelte: "./a.js", default: "./a.js" },
        },
      }),
    ).toEqual([{ specifier: "@x/svelte", kind: "svelte" }])
  })

  it("refuses what it cannot enumerate, rather than skipping it", () => {
    expect(() =>
      entriesOf({ name: "@x/pkg", exports: { "./plugins/*": "./p/*.js" } }),
    ).toThrow("pattern")
    expect(() => entriesOf({ name: "@x/pkg" })).toThrow('no "exports"')
  })
})
