import { attempt } from "../core/guard.js"

/** A value people can watch, replaced only when one of its fields differs. */
export class Observable<S extends object> {
  readonly #listeners = new Set<{ readonly tell: () => void }>()
  #value: S

  constructor(value: S) {
    this.#value = value
  }

  get value(): S {
    return this.#value
  }

  set value(next: S) {
    const before = this.#value
    const names = new Set([...Object.keys(before), ...Object.keys(next)])
    const same = [...names].every((name) => {
      const key = name as keyof S

      return before[key] === next[key]
    })

    if (same) return
    this.#value = next
    // A copy: who subscribes now has already seen this value.
    const listeners = new Set(this.#listeners)

    for (const { tell } of listeners) attempt(tell, undefined)
  }

  subscribe(listener: () => void): () => void {
    const entry = { tell: listener }

    this.#listeners.add(entry)

    return () => void this.#listeners.delete(entry)
  }
}
