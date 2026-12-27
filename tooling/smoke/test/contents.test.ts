import { describe, expect, it } from "vitest"
import { contentsProblems } from "../src/contents"

const manifest = {
  name: "@x/pkg",
  exports: {
    ".": { types: "./dist/index.d.ts", import: "./dist/index.js" },
    "./package.json": "./package.json",
  },
}
const files = [
  "package/package.json",
  "package/LICENSE",
  "package/README.md",
  "package/dist/index.js",
  "package/dist/index.d.ts",
]

describe("contentsProblems", () => {
  it("accepts a complete tarball", () => {
    expect(contentsProblems(manifest, files)).toEqual([])
  })

  it("wants the licence and the readme", () => {
    expect(
      contentsProblems(
        manifest,
        files.filter((file) => !file.endsWith("LICENSE")),
      ),
    ).toEqual(["missing LICENSE"])
  })

  it("notices an export that points at nothing", () => {
    expect(
      contentsProblems(
        manifest,
        files.filter((file) => !file.endsWith("index.d.ts")),
      ),
    ).toEqual(["exports names ./dist/index.d.ts, which is not in the tarball"])
  })

  it("keeps sources and tests out, but not a compiled `src` folder", () => {
    expect(
      contentsProblems(manifest, [
        ...files,
        "package/src/index.ts",
        "package/dist/src/Grid.svelte",
      ]),
    ).toEqual(["should not ship src/index.ts"])
  })
})
