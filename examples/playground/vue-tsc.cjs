// vue-tsc drives the TypeScript compiler through its JavaScript API, which
// TypeScript 7 no longer has. TypeScript 6 ships separately for tools like this
// one, so the playground's own compiler stays TypeScript 7 everywhere else.
require("vue-tsc").run(require.resolve("@typescript/typescript6/lib/tsc"))
