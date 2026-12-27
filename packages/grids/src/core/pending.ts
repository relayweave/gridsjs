import type { GridItem } from "../layout/types.js"
import { diff } from "./diff.js"
import type { Announcement, Emitter } from "./emitter.js"
import type { LayoutSession } from "./session.js"
import { type Cause, columnsOf, joinCauses, type State } from "./state.js"
import type { GridEvents, GridSettings } from "./types.js"

interface Ended<T> {
  readonly session: LayoutSession<T>
  readonly item: GridItem<T>
  readonly committed: boolean
}

/** What happened since listeners were last told, collected into one report. */
export class Pending<T> {
  readonly before: State<T>
  #cause: Cause | undefined
  #settings: readonly GridSettings[] = []
  #ended: readonly Ended<T>[] = []

  constructor(before: State<T>) {
    this.before = before
  }

  note(cause: Cause, settings?: GridSettings): void {
    this.#cause = joinCauses(this.#cause, cause)

    if (settings) this.#settings = [...this.#settings, settings]
  }

  end(ended: Ended<T>): void {
    this.#ended = [...this.#ended, ended]
  }

  /**
   * Returns a function that forgets everything noted from here on. Sessions that
   * ended meanwhile stay over, but what they did is undone.
   */
  checkpoint(): () => void {
    const cause = this.#cause
    const settings = this.#settings
    const count = this.#ended.length

    return () => {
      this.#cause = cause
      this.#settings = settings
      this.#ended = this.#ended.map((ended, index) =>
        index < count ? ended : { ...ended, committed: false },
      )
    }
  }

  announce({ items, options }: State<T>, emitter: Emitter<GridEvents<T>>) {
    const { before } = this
    const news: Announcement<GridEvents<T>>[] = []
    const columns = columnsOf(options)
    const previous = columnsOf(before.options)

    if (columns !== previous) news.push(["columns", { columns, previous }])

    if (this.#cause && (this.#cause.always || items !== before.items)) {
      const { source, origin, transfer } = this.#cause
      const changes = diff(before.items, items)

      news.push(["change", { items, ...changes, source, origin, transfer }])
    }

    for (const settings of this.#settings) news.push(["settings", settings])
    emitter.emit(...news)

    for (const { session, item, committed } of this.#ended) {
      emitter.after(() => session.close())
      emitter.emit(["end", { kind: session.kind, item, committed }])
    }
  }
}
