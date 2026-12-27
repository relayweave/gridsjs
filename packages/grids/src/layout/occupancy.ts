import type { Rect } from "./types.js"

/**
 * Which cells are taken. Rows are allocated on demand, and full rows are skipped
 * by their free-cell count, so first-fit stays cheap on tall layouts.
 */
export class Occupancy {
  readonly #columns: number
  #cells: Uint8Array
  #free: number[] = []
  #firstOpen = 0

  constructor(columns: number, taken: Iterable<Rect> = []) {
    this.#columns = columns
    this.#cells = new Uint8Array(columns * 32)

    for (const rect of taken) this.fill(rect)
  }

  fill(rect: Rect): void {
    const bottom = rect.y + rect.h

    this.#reserve(bottom)

    for (let y = rect.y; y < bottom; y++) {
      for (let x = rect.x; x < rect.x + rect.w; x++) {
        const cell = y * this.#columns + x

        if (this.#cells[cell] === 0) {
          this.#cells[cell] = 1
          this.#free[y]!--
        }
      }
    }

    while (this.#free[this.#firstOpen] === 0) this.#firstOpen++
  }

  isFree({ x, y, w, h }: Rect): boolean {
    return this.#blockedColumn(x, y, w, h) < 0
  }

  clear(rect: Rect): void {
    for (let y = rect.y; y < rect.y + rect.h; y++) {
      const start = y * this.#columns + rect.x

      this.#cells.fill(0, start, start + rect.w)
      this.#free[y]! += rect.w
    }

    this.#firstOpen = Math.min(this.#firstOpen, rect.y)
  }

  /** First free spot for a `w`×`h` box in reading order, starting at a cell. */
  findSpace(width: number, h: number, fromX = 0, fromY = 0): Rect {
    // Wider than the grid would never fit, however far down we look.
    const w = Math.min(width, this.#columns)
    let y = Math.max(fromY, this.#firstOpen)
    let x = y === fromY ? fromX : 0

    for (; ; y++, x = 0) {
      if (y < this.#free.length && this.#free[y]! < w) continue

      while (x + w <= this.#columns) {
        const blocked = this.#blockedColumn(x, y, w, h)

        if (blocked < 0) return { x, y, w, h }
        x = blocked + 1
      }
    }
  }

  /** Right-most taken column in the first blocked row, or -1 when free. */
  #blockedColumn(x: number, y: number, w: number, h: number): number {
    const bottom = Math.min(y + h, this.#free.length)

    for (let row = y; row < bottom; row++) {
      if (this.#free[row] === this.#columns) continue

      for (let column = x + w - 1; column >= x; column--) {
        if (this.#cells[row * this.#columns + column] === 1) return column
      }
    }

    return -1
  }

  #reserve(rows: number): void {
    const needed = rows * this.#columns

    if (needed > this.#cells.length) {
      const grown = new Uint8Array(Math.max(needed, this.#cells.length * 2))

      grown.set(this.#cells)
      this.#cells = grown
    }

    while (this.#free.length < rows) this.#free.push(this.#columns)
  }
}
