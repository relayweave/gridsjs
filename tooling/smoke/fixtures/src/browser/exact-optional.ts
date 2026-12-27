// With `exactOptionalPropertyTypes`, an optional property rejects an explicit
// `undefined` unless it is declared to accept one. Consumers forward optional
// values all the time, so every optional option and setting has to take it.
import {
  createGrid,
  type GridOptions,
  type GridSettings,
} from "@relayweave/grids"
import {
  createLayoutStore,
  httpRemote,
  parseSnapshot,
  persist,
  type PersistOptions,
} from "@relayweave/grids/persistence"

declare const element: HTMLElement
declare const maybeNumber: number | undefined
declare const maybeText: string | undefined

interface Chart {
  title: string
}

const everything: GridSettings = {
  columns: maybeNumber,
  rowHeight: undefined,
  gap: undefined,
  packing: undefined,
  minRows: maybeNumber,
  maxRows: maybeNumber,
  animate: undefined,
  readonly: undefined,
  relayout: undefined,
}
const options: GridOptions<Chart> = { ...everything, items: [], plugins: [] }
const grid = createGrid<Chart>(element, options)

// `undefined` restores the default.
grid.configure(everything)
grid.configure({ gap: undefined }, { source: "api", origin: undefined })

const store = createLayoutStore<Chart>({
  data: (value) => value as Chart,
  remote: httpRemote({
    url: maybeText ?? "/layouts/",
    headers: undefined,
    credentials: undefined,
    fetch: undefined,
  }),
  timeout: maybeNumber,
})
const persistence: PersistOptions<Chart> = {
  store,
  key: "board",
  meta: undefined,
  initial: undefined,
  debounce: maybeNumber,
  maxWait: maybeNumber,
  drafts: undefined,
  onConflict: undefined,
  onError: undefined,
}

persist(persistence)
parseSnapshot({}, { maxItems: maybeNumber })
