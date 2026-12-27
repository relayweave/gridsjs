const SETTLE_MS = 400
/** Wider than any scrollbar. Larger changes are someone resizing. */
const SCROLLBAR = 40

/**
 * Breaks the loop where a width change causes the very scrollbar that causes the
 * width change. When a width flips straight back to what it just was, the
 * narrower of the two is held until something else happens.
 */
export class SteadyWidth {
  #current = 0
  #previous = 0
  #changedAt = -Infinity
  #held: number | undefined

  next(width: number): number {
    // Hidden, which says nothing about the width.
    if (width === 0) return 0
    const now = performance.now()

    if (width !== this.#current) {
      const flipped =
        width === this.#previous &&
        Math.abs(width - this.#current) < SCROLLBAR &&
        now - this.#changedAt < SETTLE_MS

      if (flipped) this.#held = Math.min(width, this.#current)
      else this.#held = undefined
      this.#previous = this.#current
      this.#current = width
      this.#changedAt = now
    }

    return this.#held ?? width
  }
}
