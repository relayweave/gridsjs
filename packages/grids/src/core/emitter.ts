import { attempt } from "./guard.js"

interface Registration<E> {
  readonly listener: (event: E) => void
  active: boolean
}

/** One event, with its type. */
export type Announcement<Events> = {
  [K in keyof Events]: readonly [type: K, event: Events[K]]
}[keyof Events]

/**
 * Delivers events in the order they happened. An event raised by a listener waits
 * until every listener has seen the current one, so the last event a listener
 * receives always describes the latest state. A listener that throws is reported
 * and affects nobody else.
 */
export class Emitter<Events> {
  readonly #registrations = new Map<keyof Events, Set<Registration<never>>>()
  readonly #queue: (() => void)[] = []
  #busy = false

  on<K extends keyof Events>(
    type: K,
    listener: (event: Events[K]) => void,
  ): () => void {
    const registration: Registration<Events[K]> = { listener, active: true }
    const all = this.#registrations.get(type) ?? new Set()

    this.#registrations.set(type, all.add(registration))

    return () => {
      registration.active = false
      all.delete(registration)
    }
  }

  /** Events that belong together stay together, whatever listeners do. */
  emit(...events: readonly Announcement<Events>[]): void {
    this.#queue.push(
      ...events.map(
        ([type, event]) =>
          () =>
            this.#tell(type, event),
      ),
    )
    this.#deliver()
  }

  /** Run something once everything announced so far was delivered. */
  after(run: () => void): void {
    this.#queue.push(run)
    this.#deliver()
  }

  /** Deliver what is announced during `run` only after it, in that order. */
  hold(run: () => void): void {
    const outer = this.#busy

    this.#busy = true

    try {
      run()
    } finally {
      this.#busy = outer
      this.#deliver()
    }
  }

  /** Forget every listener, once the events before this were delivered. */
  clear(): void {
    this.after(() => this.#registrations.clear())
  }

  #tell<K extends keyof Events>(type: K, event: Events[K]): void {
    // A copy: listeners added now should first hear about the next event.
    const listeners = new Set(this.#registrations.get(type)) as Set<
      Registration<Events[K]>
    >

    for (const registration of listeners) {
      if (registration.active) {
        attempt(() => registration.listener(event), undefined)
      }
    }
  }

  #deliver(): void {
    if (this.#busy) return
    this.#busy = true

    for (let next = this.#queue.shift(); next; next = this.#queue.shift()) {
      next()
    }

    this.#busy = false
  }
}
