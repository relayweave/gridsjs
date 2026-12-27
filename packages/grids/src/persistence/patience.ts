const MAX_RETRY = 60_000

/** When to act: soon after changes settle, or ever later after failures. */
export class Patience {
  readonly #debounce: number
  readonly #maxWait: number
  readonly #act: () => void
  #timer: ReturnType<typeof setTimeout> | undefined
  #since: number | undefined
  #failures = 0

  constructor(debounce: number, maxWait: number, act: () => void) {
    this.#debounce = debounce
    this.#maxWait = maxWait
    this.#act = act
  }

  /** The last attempt failed, and another one is planned or under way. */
  get failing(): boolean {
    return this.#failures > 0
  }

  /** Changes arrived: act once they stop, or have gone on for too long. */
  wait(): void {
    const now = performance.now()

    this.#since ??= now
    const left = this.#since + this.#maxWait - now

    this.#plan(Math.max(0, Math.min(this.#debounce, left)))
  }

  fail(): void {
    const backoff = Math.min(MAX_RETRY, 1000 * 2 ** this.#failures++)

    // Spread out, so a recovering server is not hit by everyone at once.
    this.#plan(backoff * (0.75 + Math.random() / 2))
  }

  succeed(): void {
    this.#failures = 0
  }

  cancel(): void {
    clearTimeout(this.#timer)
    this.#timer = undefined
    this.#since = undefined
  }

  #plan(delay: number): void {
    clearTimeout(this.#timer)
    this.#timer = setTimeout(() => {
      this.cancel()
      this.#act()
    }, delay)
  }
}
