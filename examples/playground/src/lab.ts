/** A blank page exposing the library, so browser tests can build any scenario. */
import * as core from "@relayweave/grids"
import * as autoHeight from "@relayweave/grids/auto-height"
import * as defer from "@relayweave/grids/defer"
import * as dom from "@relayweave/grids/dom"
import * as drag from "@relayweave/grids/drag"
import * as keyboard from "@relayweave/grids/keyboard"
import * as layout from "@relayweave/grids/layout"
import * as lazy from "@relayweave/grids/lazy"
import * as move from "@relayweave/grids/move"
import * as nested from "@relayweave/grids/nested"
import * as persistence from "@relayweave/grids/persistence"
import * as print from "@relayweave/grids/print"
import "@relayweave/grids/print.css"
import * as resize from "@relayweave/grids/resize"
import * as responsive from "@relayweave/grids/responsive"
import "@relayweave/grids/styles.css"
import * as transfer from "@relayweave/grids/transfer"

const lab = {
  ...core,
  ...layout,
  ...autoHeight,
  ...defer,
  ...dom,
  ...drag,
  ...keyboard,
  ...lazy,
  ...move,
  ...nested,
  ...persistence,
  ...print,
  ...resize,
  ...responsive,
  ...transfer,
}

export type Lab = typeof lab

declare global {
  var lab: Lab
  var grid: core.Grid
  var other: core.Grid
}

globalThis.lab = lab
